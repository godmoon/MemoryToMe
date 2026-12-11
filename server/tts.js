/**
 * Edge 在线语音（TTS）生成与本地缓存。
 *
 * 生成的 MP3 保存在 data/tts 下，文件名是“文本 + 音色 + 语速”的哈希，
 * 同一句话只会生成一次。缓存有两种清理方式：
 * 1. 时间：超过 N 天没有被使用过的文件会被删除；
 * 2. 容量：总大小超过上限时，从最老的文件开始删，直到低于上限。
 */
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizeText } from './util.js';

const execFileAsync = promisify(execFile);

const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
const TTS_DIR = path.join(DATA_DIR, 'tts');
const TTS_BIN = process.env.EDGE_TTS_BIN || 'edge-tts';
const TTS_TIMEOUT = Math.max(5000, Number(process.env.EDGE_TTS_TIMEOUT) || 45000);
const MAX_TEXT_LENGTH = 200;
const AUDIO_EXT = '.mp3';

fs.mkdirSync(TTS_DIR, { recursive: true });

/** 精选音色：够用、稳定，设置页直接展示中文说明。 */
export const TTS_VOICES = [
    {
        id: 'zh-CN-XiaoxiaoNeural',
        name: '晓晓',
        gender: '女声',
        lang: 'zh',
        note: '温暖自然，适合日常听写',
        recommended: true,
    },
    { id: 'zh-CN-XiaoyiNeural', name: '晓伊', gender: '女声', lang: 'zh', note: '活泼清脆，孩子爱听' },
    { id: 'zh-CN-YunxiNeural', name: '云希', gender: '男声', lang: 'zh', note: '清爽年轻，语速轻快' },
    { id: 'zh-CN-YunjianNeural', name: '云健', gender: '男声', lang: 'zh', note: '沉稳有力，适合高年级' },
    { id: 'zh-CN-YunyangNeural', name: '云扬', gender: '男声', lang: 'zh', note: '字正腔圆，接近播音' },
    { id: 'zh-CN-YunxiaNeural', name: '云夏', gender: '男声', lang: 'zh', note: '少年感，轻松自然' },
    {
        id: 'en-US-AriaNeural',
        name: 'Aria',
        gender: '女声',
        lang: 'en',
        note: '清晰标准，适合认词',
        recommended: true,
    },
    { id: 'en-US-JennyNeural', name: 'Jenny', gender: '女声', lang: 'en', note: '亲切自然，发音清楚' },
    { id: 'en-US-EmmaNeural', name: 'Emma', gender: '女声', lang: 'en', note: '明快清楚，适合跟读' },
    { id: 'en-US-AndrewNeural', name: 'Andrew', gender: '男声', lang: 'en', note: '温暖自信，美式发音' },
    { id: 'en-US-BrianNeural', name: 'Brian', gender: '男声', lang: 'en', note: '随和自然，美式发音' },
    { id: 'en-US-ChristopherNeural', name: 'Christopher', gender: '男声', lang: 'en', note: '稳重清晰，美式发音' },
    { id: 'en-GB-SoniaNeural', name: 'Sonia', gender: '女声', lang: 'en', note: '英式发音，吐字清楚' },
    { id: 'en-GB-RyanNeural', name: 'Ryan', gender: '男声', lang: 'en', note: '英式发音，温和自然' },
];

const VOICE_IDS = new Set(TTS_VOICES.map((voice) => voice.id));
const DEFAULT_VOICE = { zh: 'zh-CN-XiaoxiaoNeural', en: 'en-US-AriaNeural' };

export function ttsDir() {
    return TTS_DIR;
}

export function defaultTtsVoice(lang = 'zh') {
    return lang === 'en' ? DEFAULT_VOICE.en : DEFAULT_VOICE.zh;
}

export function isKnownTtsVoice(voice) {
    return VOICE_IDS.has(String(voice || ''));
}

export function voicesFor(lang = 'zh') {
    return TTS_VOICES.filter((voice) => voice.lang === (lang === 'en' ? 'en' : 'zh'));
}

/** 把 0.85 倍速换算成 edge-tts 需要的 -15% / +10% 写法。 */
function rateArg(rate) {
    const value = Math.min(1.5, Math.max(0.5, Number(rate) || 1));
    const delta = Math.round((value - 1) * 100);
    return `${delta >= 0 ? '+' : ''}${delta}%`;
}

function cacheKey(text, voice, rate) {
    return crypto
        .createHash('sha256')
        .update(`${voice}|${rateArg(rate)}|${text}`)
        .digest('hex')
        .slice(0, 32);
}

function fileFor(key) {
    return path.join(TTS_DIR, `${key}${AUDIO_EXT}`);
}

async function statOrNull(file) {
    try {
        const stat = await fs.promises.stat(file);
        return stat.isFile() ? stat : null;
    } catch {
        return null;
    }
}

/** 读取缓存目录里的所有音频文件，按修改时间升序。 */
async function readEntries() {
    let names = [];
    try {
        names = await fs.promises.readdir(TTS_DIR);
    } catch {
        return [];
    }
    const entries = [];
    for (const name of names) {
        if (!name.endsWith(AUDIO_EXT)) continue;
        const file = path.join(TTS_DIR, name);
        const stat = await statOrNull(file);
        if (stat) entries.push({ file, name, size: stat.size, mtimeMs: stat.mtimeMs });
    }
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    return entries;
}

const inflight = new Map();

/**
 * 生成（或复用）一段语音，返回 MP3 的绝对路径。
 * 同一句话并发请求时只调用一次 edge-tts。
 */
export async function synthesize({ text, lang = 'zh', voice, rate = 1 } = {}) {
    const clean = normalizeText(text).slice(0, MAX_TEXT_LENGTH);
    if (!clean) throw new Error('没有要朗读的文字');
    const chosen = isKnownTtsVoice(voice) ? voice : defaultTtsVoice(lang);
    const key = cacheKey(clean, chosen, rate);
    const file = fileFor(key);

    const cached = await statOrNull(file);
    if (cached && cached.size > 0) {
        // 记下“最近使用”，常用语音不会因为创建时间久而被清掉
        const now = new Date();
        await fs.promises.utimes(file, now, now).catch(() => {});
        return { file, key, voice: chosen, cached: true };
    }

    if (inflight.has(key)) return inflight.get(key);

    const task = (async () => {
        const tmp = path.join(TTS_DIR, `${key}.${process.pid}.${Date.now()}.part`);
        const args = [
            '--voice',
            chosen,
            '--text',
            clean,
            `--rate=${rateArg(rate)}`,
            '--write-media',
            tmp,
        ];
        if (process.env.EDGE_TTS_PROXY) args.push('--proxy', process.env.EDGE_TTS_PROXY);

        try {
            await execFileAsync(TTS_BIN, args, {
                timeout: TTS_TIMEOUT,
                maxBuffer: 4 * 1024 * 1024,
                windowsHide: true,
            });
            const stat = await statOrNull(tmp);
            if (!stat || stat.size === 0) throw new Error('edge-tts 没有生成音频');
            await fs.promises.rename(tmp, file);
            return { file, key, voice: chosen, cached: false };
        } catch (error) {
            await fs.promises.unlink(tmp).catch(() => {});
            const detail = String(error?.stderr || error?.message || error).trim().split('\n').pop();
            throw new Error(detail || 'edge-tts 生成失败');
        }
    })().finally(() => inflight.delete(key));

    inflight.set(key, task);
    return task;
}

/** 统计缓存占用。 */
export async function ttsStats() {
    const entries = await readEntries();
    const bytes = entries.reduce((sum, entry) => sum + entry.size, 0);
    return {
        dir: TTS_DIR,
        files: entries.length,
        bytes,
        oldest: entries.length ? new Date(entries[0].mtimeMs).toISOString() : null,
        newest: entries.length ? new Date(entries[entries.length - 1].mtimeMs).toISOString() : null,
    };
}

let cleanupChain = Promise.resolve();

/**
 * 清理缓存：先按时间删过期文件，再按容量从老到新删。
 * 多次调用会排队执行，避免并发删除同一个文件。
 */
export function cleanupTts({ days = 90, maxMb = 500 } = {}) {
    const options = {
        days: Math.max(0, Number(days) || 0),
        maxMb: Math.max(0, Number(maxMb) || 0),
    };
    const run = () => doCleanup(options);
    cleanupChain = cleanupChain.then(run, run);
    return cleanupChain;
}

async function doCleanup({ days, maxMb }) {
    const entries = await readEntries();
    const now = Date.now();
    const expireMs = days > 0 ? days * 86400000 : 0;

    let removed = 0;
    let freed = 0;
    const keep = [];

    for (const entry of entries) {
        if (expireMs && now - entry.mtimeMs > expireMs) {
            try {
                await fs.promises.unlink(entry.file);
                removed += 1;
                freed += entry.size;
            } catch {
                /* 文件可能已被清空操作删掉 */
            }
        } else {
            keep.push(entry);
        }
    }

    let total = keep.reduce((sum, entry) => sum + entry.size, 0);
    const limit = maxMb * 1024 * 1024;
    if (limit > 0 && total > limit) {
        for (const entry of keep) {
            if (total <= limit) break;
            try {
                await fs.promises.unlink(entry.file);
                total -= entry.size;
                removed += 1;
                freed += entry.size;
            } catch {
                /* ignore */
            }
        }
    }

    return { removed, freed, bytes: total };
}

/** 清空全部语音缓存，返回删除数量和释放的空间。 */
export async function clearTts() {
    const entries = await readEntries();
    let removed = 0;
    let freed = 0;
    for (const entry of entries) {
        try {
            await fs.promises.unlink(entry.file);
            removed += 1;
            freed += entry.size;
        } catch {
            /* ignore */
        }
    }
    // 顺手清理中断留下的临时文件
    try {
        const names = await fs.promises.readdir(TTS_DIR);
        await Promise.all(
            names
                .filter((name) => name.endsWith('.part'))
                .map((name) => fs.promises.unlink(path.join(TTS_DIR, name)).catch(() => {})),
        );
    } catch {
        /* ignore */
    }
    return { removed, freed };
}
