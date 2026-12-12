import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { todayStr, normKey } from './util.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'memorytome.db');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS words (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    norm TEXT NOT NULL,
    pinyin TEXT NOT NULL DEFAULT '',
    lang TEXT NOT NULL DEFAULT 'zh',
    meaning TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '自定义',
    tags TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    stage INTEGER NOT NULL DEFAULT 0,
    interval_days INTEGER NOT NULL DEFAULT 0,
    ease REAL NOT NULL DEFAULT 2.5,
    due_date TEXT,
    last_review TEXT,
    first_seen TEXT,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    streak INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    advance_rank INTEGER NOT NULL DEFAULT 0,
    UNIQUE (norm, lang)
);

CREATE INDEX IF NOT EXISTS idx_words_due ON words(lang, archived, status, due_date);
CREATE INDEX IF NOT EXISTS idx_words_created ON words(created_at);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    lang TEXT NOT NULL DEFAULT 'zh',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    finished_at TEXT,
    total INTEGER NOT NULL DEFAULT 0,
    correct INTEGER NOT NULL DEFAULT 0,
    wrong INTEGER NOT NULL DEFAULT 0,
    new_count INTEGER NOT NULL DEFAULT 0,
    review_count INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0,
    elapsed_ms INTEGER NOT NULL DEFAULT 0,
    config TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date, lang);

CREATE TABLE IF NOT EXISTS session_items (
    session_id TEXT NOT NULL,
    word_id INTEGER NOT NULL,
    position INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'review',
    result TEXT,
    chars_wrong TEXT NOT NULL DEFAULT '[]',
    answered_at TEXT,
    elapsed_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, position),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word_id INTEGER NOT NULL,
    session_id TEXT,
    date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    result TEXT NOT NULL,
    chars_wrong TEXT NOT NULL DEFAULT '[]',
    interval_before INTEGER NOT NULL DEFAULT 0,
    interval_after INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_reviews_word ON reviews(word_id, date);
CREATE INDEX IF NOT EXISTS idx_reviews_date ON reviews(date);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS math_sessions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    grade INTEGER NOT NULL,
    -- 学期：1 = 上册，2 = 下册
    term INTEGER NOT NULL DEFAULT 1,
    -- 当天完成后的加练轮次，不计学习积分
    is_extra INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    target_count INTEGER NOT NULL,
    streak_required INTEGER NOT NULL,
    max_count INTEGER NOT NULL,
    answered_count INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    current_streak INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    elapsed_ms INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_math_sessions_date ON math_sessions(date, status);

CREATE TABLE IF NOT EXISTS math_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    type TEXT NOT NULL,
    expression TEXT NOT NULL,
    answer_json TEXT NOT NULL,
    user_answer TEXT,
    is_correct INTEGER,
    answered_at TEXT,
    elapsed_ms INTEGER NOT NULL DEFAULT 0,
    UNIQUE (session_id, position),
    FOREIGN KEY (session_id) REFERENCES math_sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_math_items_session ON math_items(session_id, position);
CREATE INDEX IF NOT EXISTS idx_math_items_answered ON math_items(answered_at);

-- 学习积分：每科每天一条，完成当天任务时写入
CREATE TABLE IF NOT EXISTS subject_points (
    date TEXT NOT NULL,
    subject TEXT NOT NULL,
    streak_day INTEGER NOT NULL DEFAULT 0,
    attendance_points REAL NOT NULL DEFAULT 0,
    accuracy REAL,
    performance_points REAL NOT NULL DEFAULT 0,
    total_points REAL NOT NULL DEFAULT 0,
    correct INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    computed_at TEXT NOT NULL,
    PRIMARY KEY (date, subject)
);

CREATE INDEX IF NOT EXISTS idx_subject_points_date ON subject_points(date);
`);

// 旧库没有新列时补上，避免升级后启动失败
function ensureColumn(table, column, definition) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((item) => item.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
}

// advance_rank > 0 表示被“提前”，数字越小越先复习
ensureColumn('words', 'advance_rank', 'INTEGER NOT NULL DEFAULT 0');
// 学习时间统计：老库补上用时字段
ensureColumn('sessions', 'elapsed_ms', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('session_items', 'elapsed_ms', 'INTEGER NOT NULL DEFAULT 0');
// 数学学期细分：老库的数学任务都按上册处理
ensureColumn('math_sessions', 'term', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('math_sessions', 'is_extra', 'INTEGER NOT NULL DEFAULT 0');

export const DEFAULT_SETTINGS = {
    // 语文、英语各自维护每日总词数和其中想学的新词数
    // 新词不够时用复习词补，复习词不够时用新词补，最终凑够每天总词数
    zhDailyTotal: 20,
    zhNewPerDay: 5,
    enDailyTotal: 20,
    enNewPerDay: 5,
    order: 'mixed',
    showPinyin: true,
    autoSpeak: true,
    speechRate: 0.85,
    voiceURI: '',
    enVoiceURI: '',
    // 默认使用 Edge 在线自然语音，失败时前端自动回退到浏览器朗读
    ttsEngine: 'edge',
    edgeZhVoice: 'zh-CN-XiaoxiaoNeural',
    edgeEnVoice: 'en-US-AriaNeural',
    ttsCacheDays: 90,
    ttsCacheMaxMb: 500,
    theme: 'paper',
    lang: 'zh',
    showMeaning: true,
    // 数学每日任务：学期由年级 + 上下册组成；题量和连对要求都可以自己设置
    mathGrade: 3,
    mathTerm: 1,
    // 每天最少做多少道（含做错的）
    mathMinCount: 20,
    // 每天最多做的题数（含做错的），必须大于最少做题数
    mathMaxCount: 60,
    // 中途答错后，最后要连续做对多少道才能结束
    mathStreakCount: 20,
};

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);

function readSetting(key) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return undefined;
    try {
        return JSON.parse(row.value);
    } catch {
        return row.value;
    }
}

export function getSettings() {
    const result = {};
    for (const key of SETTING_KEYS) {
        const value = readSetting(key);
        result[key] = value === undefined ? DEFAULT_SETTINGS[key] : value;
    }

    // 旧版本语文、英语分别保存“每天复习 + 每天新词”，没有单独的每日总词数。
    // 升级时把“复习 + 新词”换算成每天总词数，新词数保持不变。
    const legacyGlobalTotal = readSetting('dailyTotal');
    const legacyGlobalNew = readSetting('newPerDay');
    for (const lang of ['zh', 'en']) {
        const totalKey = `${lang}DailyTotal`;
        if (readSetting(totalKey) !== undefined) continue;

        const legacyReview = readSetting(`${lang}ReviewPerDay`);
        const legacyNew = readSetting(`${lang}NewPerDay`);
        let legacyTotal;
        if (legacyReview !== undefined || legacyNew !== undefined) {
            legacyTotal = (Number(legacyReview) || 0) + (Number(legacyNew) || 0);
        } else if (legacyGlobalTotal !== undefined) {
            legacyTotal = Number(legacyGlobalTotal);
        }
        if (legacyTotal !== undefined && Number.isFinite(legacyTotal)) {
            result[totalKey] = Math.min(100, Math.max(1, Math.round(legacyTotal)));
        }
        // 更早的版本只有一组全局新词数
        if (readSetting(`${lang}NewPerDay`) === undefined && legacyGlobalNew !== undefined) {
            result[`${lang}NewPerDay`] = Math.min(50, Math.max(0, Math.round(Number(legacyGlobalNew) || 0)));
        }
    }
    // 新词数不能超过每天总词数
    for (const lang of ['zh', 'en']) {
        const total = Math.min(100, Math.max(1, Math.round(Number(result[`${lang}DailyTotal`]) || 20)));
        const fresh = Math.round(Number(result[`${lang}NewPerDay`]));
        result[`${lang}DailyTotal`] = total;
        result[`${lang}NewPerDay`] = Math.min(50, total, Math.max(0, Number.isFinite(fresh) ? fresh : 5));
    }
    // 旧版本数学只有一个“每天题数”，升级后拆成三个可配置项：
    // 最少做多少道、最多做多少道、连对要求。原来的最多做是每天题数的 3 倍。
    const legacyMathDaily = readSetting('mathDailyCount');
    if (legacyMathDaily !== undefined) {
        const legacy = Math.min(100, Math.max(1, Math.round(Number(legacyMathDaily) || 20)));
        const legacyMax = Math.min(300, Math.max(legacy + 1, legacy * 3));
        if (readSetting('mathMinCount') === undefined) result.mathMinCount = legacy;
        if (readSetting('mathMaxCount') === undefined) result.mathMaxCount = legacyMax;
        if (readSetting('mathStreakCount') === undefined) {
            result.mathStreakCount = Math.min(legacyMax, Math.min(20, legacy));
        }
    }
    return result;
}

/**
 * 把“语文/英语分开的每日计划”换算成 buildPlan 认识的通用格式。
 * 每天总词数固定，新词数是其中想学多少个；不够的部分由另一种词补齐。
 */
export function planSettings(settings, lang = 'zh') {
    const en = lang === 'en';
    const totalValue = Number(en ? settings.enDailyTotal : settings.zhDailyTotal);
    const newValue = Number(en ? settings.enNewPerDay : settings.zhNewPerDay);

    const dailyTotal = Math.min(100, Math.max(1, Math.round(Number.isFinite(totalValue) ? totalValue : 20)));
    const newPerDay = Math.min(
        dailyTotal,
        Math.max(0, Math.round(Number.isFinite(newValue) ? newValue : Math.min(5, dailyTotal))),
    );

    return {
        ...settings,
        dailyTotal,
        newPerDay,
    };
}

export function saveSettings(patch) {
    const stmt = db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    for (const key of SETTING_KEYS) {
        if (patch[key] === undefined) continue;
        stmt.run(key, JSON.stringify(patch[key]));
    }
    return getSettings();
}

export function wordFromRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        text: row.text,
        pinyin: row.pinyin,
        lang: row.lang,
        meaning: row.meaning,
        note: row.note,
        category: row.category,
        tags: row.tags ? row.tags.split(',').filter(Boolean) : [],
        source: row.source,
        createdAt: row.created_at,
        status: row.status,
        stage: row.stage,
        intervalDays: row.interval_days,
        ease: row.ease,
        dueDate: row.due_date,
        lastReview: row.last_review,
        firstSeen: row.first_seen,
        correctCount: row.correct_count,
        wrongCount: row.wrong_count,
        streak: row.streak,
        lapses: row.lapses,
        archived: !!row.archived,
        advanceRank: row.advance_rank || 0,
        accuracy:
            row.correct_count + row.wrong_count > 0
                ? Math.round((row.correct_count / (row.correct_count + row.wrong_count)) * 100)
                : null,
    };
}

export function getWord(id) {
    return wordFromRow(db.prepare('SELECT * FROM words WHERE id = ?').get(Number(id)));
}

export function findWord(text, lang = 'zh') {
    return wordFromRow(
        db.prepare('SELECT * FROM words WHERE norm = ? AND lang = ?').get(normKey(text, lang), lang),
    );
}

export function listAllActiveWords(lang) {
    const rows = db
        .prepare('SELECT * FROM words WHERE lang = ? AND archived = 0 AND status != ? ORDER BY id ASC')
        .all(lang, 'suspended');
    return rows.map(wordFromRow);
}

/**
 * 插入一个词。已存在时返回 { inserted:false, word }。
 */
export function insertWord(input) {
    const text = String(input.text || '').trim();
    const lang = input.lang === 'en' ? 'en' : 'zh';
    if (!text) return { inserted: false, word: null, reason: 'empty' };
    const norm = normKey(text, lang);
    const existing = db.prepare('SELECT * FROM words WHERE norm = ? AND lang = ?').get(norm, lang);
    if (existing) return { inserted: false, word: wordFromRow(existing), reason: 'duplicate' };

    const now = new Date().toISOString();
    const result = db
        .prepare(
            `INSERT INTO words
             (text, norm, pinyin, lang, meaning, note, category, tags, source, created_at, first_seen)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
            text,
            norm,
            String(input.pinyin || '').trim(),
            lang,
            String(input.meaning || '').trim(),
            String(input.note || '').trim(),
            String(input.category || '自定义').trim() || '自定义',
            Array.isArray(input.tags) ? input.tags.join(',') : String(input.tags || '').trim(),
            String(input.source || '').trim(),
            now,
            todayStr(),
        );
    return {
        inserted: true,
        word: getWord(Number(result.lastInsertRowid)),
        reason: null,
    };
}

export function countWords(where = '', params = []) {
    return db.prepare(`SELECT COUNT(*) AS n FROM words ${where}`).get(...params).n;
}

export function deleteWord(id) {
    return db.prepare('DELETE FROM words WHERE id = ?').run(Number(id)).changes > 0;
}

export function insertReview({ wordId, sessionId, date, result, charsWrong, intervalBefore, intervalAfter }) {
    db.prepare(
        `INSERT INTO reviews
         (word_id, session_id, date, created_at, result, chars_wrong, interval_before, interval_after)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
        wordId,
        sessionId || null,
        date,
        new Date().toISOString(),
        result,
        JSON.stringify(charsWrong || []),
        intervalBefore || 0,
        intervalAfter || 0,
    );
}

export function getReviewDates() {
    return db
        .prepare("SELECT date, COUNT(*) AS n, SUM(result = 'correct') AS correct FROM reviews GROUP BY date ORDER BY date")
        .all();
}
