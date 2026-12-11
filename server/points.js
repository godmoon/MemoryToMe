/**
 * 学习积分。
 *
 * 规则集中在 POINT_RULES 里，以后调整分值只改这里：
 * - 每科每天完成一次正常任务就记一条积分；
 * - 连续学习第 1 天 1 分、第 2 天 2 分……第 7 天 7 分，之后每天都是 7 分；
 * - 当天正确率折算成 0–5 分（正确率 / 100 × 5）；
 * - 当天积分 = 连续加成分 + 正确率积分，每科每天最多 12 分。
 *
 * 额外练习（config.extra）和数学“做到上限”（capped）不算完成，不发积分。
 */
import { db } from './db.js';
import { addDays, clamp, safeJson, todayStr } from './util.js';

export const POINT_SUBJECTS = ['zh', 'en', 'math'];

export const POINT_RULES = {
    // 连续学习加成的上限：第 7 天及以后每天 7 分
    maxStreakPoints: 7,
    // 正确率积分每天每科最多 5 分
    maxPerformancePoints: 5,
    // 正确率按 100 分制折算
    accuracyMax: 100,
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
                 WHERE date = ? AND status = 'completed'`,
            )
            .get(date);
        return { correct: row.correct || 0, total: row.total || 0 };
    }

    const rows = db
        .prepare("SELECT config, correct, total FROM sessions WHERE date = ? AND lang = ? AND status = 'done'")
        .all(date, SUBJECT_LANG[subject]);
    let correct = 0;
    let total = 0;
    for (const row of rows) {
        const config = safeJson(row.config, {});
        if (config.extra) continue; // 额外练习不计入当天正确率积分
        correct += row.correct || 0;
        total += row.total || 0;
    }
    return { correct, total };
}

/** 某科所有完成过的日期，用于回溯连续天数。 */
function completedDateSet(subject) {
    const set = new Set();
    if (subject === 'math') {
        for (const row of db.prepare("SELECT DISTINCT date FROM math_sessions WHERE status = 'completed'").all()) {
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
 * 重新计算并写入某天某科的积分。
 * 每科每天只保留一条记录，重复完成同一天的任务会按当天汇总重新算，不会叠加。
 */
export function refreshDailyPoints(date, subject) {
    if (!isSubject(subject)) return null;
    const { correct, total } = subjectTotals(subject, date);
    const done = total > 0 && completedDateSet(subject).has(date);

    if (!done) {
        db.prepare('DELETE FROM subject_points WHERE date = ? AND subject = ?').run(date, subject);
        return null;
    }

    const streakDay = streakEndingAt(subject, date);
    const attendancePoints = Math.min(POINT_RULES.maxStreakPoints, Math.max(0, streakDay));
    const rawAccuracy = (correct / total) * POINT_RULES.accuracyMax;
    const accuracy = round1(Math.min(POINT_RULES.accuracyMax, rawAccuracy));
    const performancePoints = round1((accuracy / POINT_RULES.accuracyMax) * POINT_RULES.maxPerformancePoints);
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
