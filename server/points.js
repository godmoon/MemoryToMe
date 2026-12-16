/**
 * 学习积分。
 *
 * 规则集中在 POINT_RULES 里，以后调整分值只改这里：
 * - 每科每天完成一次正常任务就记一条积分；
 * - 连续学习每天在基础分上 +1：第 1 天 1 分、第 2 天 2 分……最多 7 分；
 * - 中间断一天，基础分减 2（断几天就减几个 2，最低减到 0），回来继续时再从基础分 +1；
 *   例如第 4 天 4 分后断一天，下一次学习拿 3 分；
 * - 当天正确率折算成 0–5 分（正确率 / 100 × 5）；
 * - 语文、英语的新词在计算积分时按 0.1 权重折算（复习词、易错词权重为 1），
 *   但页面和统计里显示的正确率仍按实际答对数计算，不受这个权重影响；
 * - 当天积分 = 连续加成分 + 正确率积分，每科每天最多 12 分。
 *
 * 额外练习（config.extra）和数学额外加练（is_extra）不计分；
 * 数学做满上限（capped）也算完成当天任务。
 */
import { db } from './db.js';
import { addDays, clamp, diffDays, safeJson, todayStr } from './util.js';

export const POINT_SUBJECTS = ['zh', 'en', 'math'];

export const POINT_RULES = {
    // 连续学习加成的上限：基础分最高累计到 7 分（第 7 天及以后每天 7 分）
    maxStreakPoints: 7,
    // 断一天，基础分减 2；连续断几天就扣几个 2 分
    breakPenalty: 2,
    // 正确率积分每天每科最多 5 分
    maxPerformancePoints: 5,
    // 正确率按 100 分制折算
    accuracyMax: 100,
    // 语文、英语新词在计算正确率积分时的权重（只影响积分，不影响展示的正确率）
    newWordAccuracyWeight: 0.1,
};

const SUBJECT_LANG = { zh: 'zh', en: 'en' };

function round1(value) {
    return Math.round((Number(value) || 0) * 10) / 10;
}

function isSubject(subject) {
    return POINT_SUBJECTS.includes(subject);
}

/** 某科当天完成任务的汇总（额外练习不计入正确率）。 */
function subjectTotals(subject, date) {
    if (subject === 'math') {
        const row = db
            .prepare(
                `SELECT COALESCE(SUM(correct_count), 0) AS correct,
                        COALESCE(SUM(answered_count), 0) AS total
                 FROM math_sessions
                 WHERE date = ? AND is_extra = 0 AND status IN ('completed', 'capped')`,
            )
            .get(date);
        return { correct: row.correct || 0, total: row.total || 0, newCorrect: 0, newTotal: 0 };
    }

    const rows = db
        .prepare("SELECT id, config, correct, total FROM sessions WHERE date = ? AND lang = ? AND status = 'done'")
        .all(date, SUBJECT_LANG[subject]);
    let correct = 0;
    let total = 0;
    let newCorrect = 0;
    let newTotal = 0;
    const newStmt = db.prepare(
        `SELECT COALESCE(SUM(result = 'correct'), 0) AS correct,
                COUNT(*) AS total
         FROM session_items
         WHERE session_id = ? AND kind = 'new' AND result IS NOT NULL`,
    );
    for (const row of rows) {
        const config = safeJson(row.config, {});
        if (config.extra) continue; // 额外练习不计入当天正确率积分
        correct += row.correct || 0;
        total += row.total || 0;
        const fresh = newStmt.get(row.id);
        newCorrect += fresh.correct || 0;
        newTotal += fresh.total || 0;
    }
    return { correct, total, newCorrect, newTotal };
}

/** 某科所有完成过的日期，用于回溯连续天数。 */
function completedDateSet(subject) {
    const set = new Set();
    if (subject === 'math') {
        for (const row of db
            .prepare(
                "SELECT DISTINCT date FROM math_sessions WHERE is_extra = 0 AND status IN ('completed', 'capped')",
            )
            .all()) {
            set.add(row.date);
        }
        return set;
    }

    const rows = db
        .prepare("SELECT date, config FROM sessions WHERE lang = ? AND status = 'done'")
        .all(SUBJECT_LANG[subject]);
    for (const row of rows) {
        const config = safeJson(row.config, {});
        if (config.extra) continue;
        set.add(row.date);
    }
    return set;
}

function streakFromSet(set, date) {
    if (!set.has(date)) return 0;
    let streak = 0;
    let cursor = date;
    // 正常使用不会超过几千天，加个上限避免数据异常时死循环
    while (set.has(cursor) && streak < 3650) {
        streak += 1;
        cursor = addDays(cursor, -1);
    }
    return streak;
}

/** 截至某天（含当天）的连续学习天数。 */
export function streakEndingAt(subject, date) {
    if (!isSubject(subject)) return 0;
    return streakFromSet(completedDateSet(subject), date);
}

/**
 * 当前连续天数：今天完成了就算到今天，今天还没完成就算截至昨天仍保持的天数。
 */
export function currentStreak(subject) {
    if (!isSubject(subject)) return 0;
    const set = completedDateSet(subject);
    const today = todayStr();
    if (set.has(today)) return streakFromSet(set, today);
    return streakFromSet(set, addDays(today, -1));
}

function pointsFromRow(row) {
    if (!row) return null;
    return {
        date: row.date,
        subject: row.subject,
        streakDay: row.streak_day,
        attendancePoints: row.attendance_points,
        accuracy: row.accuracy,
        performancePoints: row.performance_points,
        totalPoints: row.total_points,
        correct: row.correct,
        total: row.total,
        computedAt: row.computed_at,
    };
}

/** 读取已经发过的积分；没有记录时返回 null。 */
export function getSubjectPoints(subject, date) {
    if (!isSubject(subject)) return null;
    return pointsFromRow(db.prepare('SELECT * FROM subject_points WHERE date = ? AND subject = ?').get(date, subject));
}

/** 某天所有科目的积分，没完成的科目为 null。 */
export function getDayPoints(date) {
    const result = {};
    for (const subject of POINT_SUBJECTS) result[subject] = getSubjectPoints(subject, date);
    return result;
}

/**
 * 按历史完成记录推演某天的连续加成。
 * 不用每天定时扣分：发分时用上次完成日期、基础分和中间间隔天数算出来。
 */
function attendanceForDate(subject, date) {
    const set = completedDateSet(subject);
    if (!set.has(date)) return null;

    const dates = [...set].filter((item) => item <= date).sort();
    let base = 0;
    let streakDay = 0;
    let prev = null;

    for (const current of dates) {
        if (prev) {
            const gap = diffDays(prev, current);
            if (gap > 1) {
                // 断一天减 2 分，连续断几天就减几个 2 分，最低到 0
                base = Math.max(0, base - POINT_RULES.breakPenalty * (gap - 1));
                streakDay = 1;
            } else {
                streakDay += 1;
            }
        } else {
            streakDay = 1;
        }
        base = Math.min(POINT_RULES.maxStreakPoints, base + 1);
        prev = current;
    }

    return { attendancePoints: base, streakDay };
}

/**
 * 重新计算并写入某天某科的积分。
 * 每科每天只保留一条记录，重复完成同一天的任务会按当天汇总重新算，不会叠加。
 */
export function refreshDailyPoints(date, subject) {
    if (!isSubject(subject)) return null;
    const { correct, total, newCorrect, newTotal } = subjectTotals(subject, date);
    const attendance = attendanceForDate(subject, date);

    if (!attendance || total <= 0) {
        db.prepare('DELETE FROM subject_points WHERE date = ? AND subject = ?').run(date, subject);
        return null;
    }

    const streakDay = attendance.streakDay;
    const attendancePoints = attendance.attendancePoints;
    const rawAccuracy = (correct / total) * POINT_RULES.accuracyMax;
    const accuracy = round1(Math.min(POINT_RULES.accuracyMax, rawAccuracy));

    // 计算积分时，语文、英语的新词只占 0.1 权重（复习/易错词权重为 1）；
    // 上面写入的 accuracy 仍是未加权的真实正确率，展示和统计都不变。
    let pointAccuracy = accuracy;
    if (subject !== 'math' && newTotal > 0) {
        const countedNew = Math.min(newTotal, total);
        const countedNewCorrect = Math.min(newCorrect, countedNew, correct);
        const reviewTotal = total - countedNew;
        const reviewCorrect = correct - countedNewCorrect;
        const weight = POINT_RULES.newWordAccuracyWeight;
        const weightedTotal = reviewTotal + countedNew * weight;
        const weightedCorrect = reviewCorrect + countedNewCorrect * weight;
        pointAccuracy =
            weightedTotal > 0
                ? Math.min(POINT_RULES.accuracyMax, (weightedCorrect / weightedTotal) * POINT_RULES.accuracyMax)
                : 0;
    }
    const performancePoints = round1(
        (pointAccuracy / POINT_RULES.accuracyMax) * POINT_RULES.maxPerformancePoints,
    );
    const totalPoints = round1(attendancePoints + performancePoints);

    db.prepare(
        `INSERT INTO subject_points
         (date, subject, streak_day, attendance_points, accuracy, performance_points, total_points,
          correct, total, computed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(date, subject) DO UPDATE SET
             streak_day = excluded.streak_day,
             attendance_points = excluded.attendance_points,
             accuracy = excluded.accuracy,
             performance_points = excluded.performance_points,
             total_points = excluded.total_points,
             correct = excluded.correct,
             total = excluded.total,
             computed_at = excluded.computed_at`,
    ).run(
        date,
        subject,
        streakDay,
        attendancePoints,
        accuracy,
        performancePoints,
        totalPoints,
        correct,
        total,
        new Date().toISOString(),
    );

    return getSubjectPoints(subject, date);
}

/**
 * 最近若干天的积分汇总，供统计页使用。
 * 只统计已经发过积分的日期；升级前的历史完成记录不回溯发分。
 */
export function pointsSummary(days = 14) {
    const span = clamp(days, 1, 90);
    const end = todayStr();
    const start = addDays(end, -span + 1);

    // 每次看统计都重算今天：既兜底“完成时没来得及写入”，也方便以后调整分值后当天立即生效。
    // 历史日期保持当时的积分，不回溯重算。
    for (const subject of POINT_SUBJECTS) {
        refreshDailyPoints(end, subject);
    }

    const rows = db
        .prepare('SELECT * FROM subject_points WHERE date >= ? AND date <= ?')
        .all(start, end);
    const map = new Map(rows.map((row) => [`${row.date}|${row.subject}`, pointsFromRow(row)]));

    const list = [];
    const totals = { zh: 0, en: 0, math: 0, total: 0 };
    for (let i = 0; i < span; i += 1) {
        const date = addDays(start, i);
        const entry = { date, zh: 0, en: 0, math: 0, total: 0, detail: {} };
        for (const subject of POINT_SUBJECTS) {
            const item = map.get(`${date}|${subject}`) || null;
            entry[subject] = item ? item.totalPoints : 0;
            entry.total = round1(entry.total + entry[subject]);
            entry.detail[subject] = item;
            totals[subject] = round1(totals[subject] + entry[subject]);
        }
        totals.total = round1(totals.total + entry.total);
        list.push(entry);
    }

    const today = list[list.length - 1] || { date: end, zh: 0, en: 0, math: 0, total: 0, detail: {} };
    const grand = db.prepare('SELECT COALESCE(SUM(total_points), 0) AS total FROM subject_points').get();

    return {
        start,
        end,
        rules: POINT_RULES,
        grandTotal: round1(grand.total),
        today: {
            date: today.date,
            zh: today.zh,
            en: today.en,
            math: today.math,
            total: today.total,
            detail: today.detail,
        },
        streaks: {
            zh: currentStreak('zh'),
            en: currentStreak('en'),
            math: currentStreak('math'),
        },
        days: list,
        totals,
    };
}
