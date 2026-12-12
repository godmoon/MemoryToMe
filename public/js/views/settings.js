import { api } from '../api.js';
import { saveSettings, store } from '../store.js';
import { applyTheme } from '../theme.js';
import {
    confirmDialog,
    escapeHtml,
    getVoices,
    isNaturalVoice,
    loadVoices,
    speakFor,
    toast,
} from '../utils.js';

const ORDER_LABEL = {
    mixed: '混合穿插（推荐）',
    'reviews-first': '先复习，再新词',
    'new-first': '先新词，再复习',
};

const THEMES = [
    ['paper', '暖纸'],
    ['night', '夜读'],
    ['mint', '薄荷'],
];

function switchRow(id, title, desc, checked) {
    return `
        <div class="setting-row">
            <div class="setting-text"><strong>${title}</strong><span>${desc}</span></div>
            <label class="switch">
                <input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>
                <span class="track"></span>
            </label>
        </div>`;
}

function planCard(lang, title, desc, settings) {
    const review = settings[`${lang}ReviewPerDay`] ?? 15;
    const fresh = settings[`${lang}NewPerDay`] ?? 5;
    const max = settings[`${lang}MaxNew`] ?? 10;
    return `
        <div class="card card-pad">
            <div class="section-head" style="margin-bottom:4px">
                <div><h2>${title}</h2><p>${desc}</p></div>
                <span class="badge ${lang === 'en' ? 'badge-blue' : 'badge-jade'}">${lang === 'en' ? 'EN' : '语文'}</span>
            </div>

            <div class="setting-row">
                <div class="setting-text"><strong>每天复习</strong><span>每天最多安排多少个复习词（0–100）。</span></div>
                <input class="number-input" id="${lang}ReviewPerDay" type="number" min="0" max="100" value="${review}">
            </div>
            <div class="setting-row">
                <div class="setting-text"><strong>每天新词</strong><span>每天最多第一次听写几个词（0–50）。</span></div>
                <input class="number-input" id="${lang}NewPerDay" type="number" min="0" max="50" value="${fresh}">
            </div>
            <div class="setting-row" style="border-bottom:0">
                <div class="setting-text"><strong>新词上限</strong><span>即使复习词少，新词也不会超过这个数（0–50）。</span></div>
                <input class="number-input" id="${lang}MaxNew" type="number" min="0" max="50" value="${max}">
            </div>

            <p class="small muted" style="margin:4px 0 0">每天总词量 = 复习数量 + 新词数量，最多 100 个。</p>
        </div>`;
}

function mathSemesterOptions(grade, term) {
    const names = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'];
    const options = [];
    names.forEach((name, index) => {
        const value = index + 1;
        [1, 2].forEach((item) => {
            options.push(
                `<option value="${value}-${item}" ${
                    grade === value && term === item ? 'selected' : ''
                }>${name}${item === 2 ? '下' : '上'}</option>`,
            );
        });
    });
    return options.join('');
}

function mathCard(settings) {
    const grade = Number(settings.mathGrade) || 3;
    const term = Number(settings.mathTerm) === 2 ? 2 : 1;
    const count = Number(settings.mathDailyCount) || 30;
    const streak = Math.min(20, count);
    return `
        <div class="card card-pad math-settings-card">
            <div class="section-head" style="margin-bottom:4px">
                <div><h2>数学每日任务</h2><p>选好学期和每天题数，连对要求和上限会自动算好。</p></div>
                <span class="badge badge-amber">数学</span>
            </div>

            <div class="setting-row">
                <div class="setting-text"><strong>学期</strong><span>按人教版这一册的计算内容出题，不会超纲。</span></div>
                <select class="select" id="mathSemester" style="width:auto;min-width:130px">
                    ${mathSemesterOptions(grade, term)}
                </select>
            </div>

            <div class="setting-row">
                <div class="setting-text"><strong>每天题数</strong><span>每天要做对多少道（10–30 道）。</span></div>
                <input class="number-input" id="mathDailyCount" type="number" min="10" max="30" value="${count}">
            </div>

            <div class="setting-row" style="border-bottom:0">
                <div class="setting-text">
                    <strong>自动规则</strong>
                    <span id="math-rule-preview">做对 ${count} 道 · 最后连对 ${streak} 道 · 最多做 ${count * 3} 道</span>
                </div>
                <a class="btn btn-sm" href="#/math">打开今日任务</a>
            </div>

            <p class="small muted" style="margin:6px 0 0">
                错一题连对会重新数；做满上限也算完成当天任务。完成后还想练，可以在数学页点“再来一轮”，加练不计积分。
                正在进行的任务会保持开始时的学期和题数，改动从下一组任务生效。
            </p>
        </div>`;
}

function voiceOptions(lang, selected) {
    const voices = getVoices(lang);
    if (!voices.length) {
        return '<option value="">浏览器默认声音</option>';
    }
    const best = voices[0];
    return `
        <option value="">自动选择${best ? `（${escapeHtml(best.name)}）` : ''}</option>
        ${voices
            .map((voice) => {
                const recommended = voice === best && isNaturalVoice(voice) ? ' · 推荐' : '';
                return `<option value="${escapeHtml(voice.voiceURI)}" ${voice.voiceURI === selected ? 'selected' : ''}>${escapeHtml(
                    `${voice.name}（${voice.lang}）${recommended}`,
                )}</option>`;
            })
            .join('')}`;
}

function fmtBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function edgeVoiceOptions(lang, selected, info) {
    const list = (info?.voices || []).filter((voice) => voice.lang === lang);
    if (!list.length) return '<option value="">使用默认音色</option>';
    return list
        .map(
            (voice) =>
                `<option value="${escapeHtml(voice.id)}" ${voice.id === selected ? 'selected' : ''}>${escapeHtml(
                    `${voice.name} · ${voice.gender} · ${voice.note}`,
                )}${voice.recommended ? '（推荐）' : ''}</option>`,
        )
        .join('');
}

function cacheInfoText(info) {
    if (!info) return '暂时读取不到缓存信息';
    return `${info.files} 个文件 · ${fmtBytes(info.bytes)} / 上限 ${info.maxMb} MB`;
}

export async function render(root, ctx) {
    const settings = { ...store.settings };
    let ttsInfo = null;
    try {
        ttsInfo = await api.get('/api/tts/info');
    } catch {
        ttsInfo = null;
    }

    root.innerHTML = `
        <div class="fade-up">
            <div class="section-head">
                <div>
                    <h1 class="page-title">设置</h1>
                    <p class="page-sub">把每天的节奏调到刚刚好。改动会自动保存。</p>
                </div>
                <span class="badge badge-jade">数据保存在本机</span>
            </div>

            <div class="settings-grid">
                ${planCard('zh', '语文每日计划', '每天听写多少复习词、加入多少新词，单独设置。', settings)}
                ${planCard('en', '英语每日计划', '认单词的节奏和语文分开，互不影响。', settings)}
                ${mathCard(settings)}

                <div class="card card-pad">
                    <div class="section-head" style="margin-bottom:4px">
                        <div><h2>排列方式</h2><p>语文和英语共用，新词和复习词怎么穿插。</p></div>
                    </div>
                    <div class="setting-row" style="border-bottom:0">
                        <div class="setting-text"><strong>新旧词顺序</strong><span>混合穿插更轻松，也可以先复习或先学新词。</span></div>
                        <select class="select" id="order" style="width:auto;min-width:170px">
                            ${Object.entries(ORDER_LABEL)
                                .map(([key, label]) => `<option value="${key}" ${settings.order === key ? 'selected' : ''}>${label}</option>`)
                                .join('')}
                        </select>
                    </div>
                </div>

                <div class="card card-pad">
                    <div class="section-head" style="margin-bottom:4px">
                        <div><h2>朗读与显示</h2><p>听不清就慢一点；想自己挑战就关掉拼音。</p></div>
                    </div>

                    ${switchRow('showPinyin', '听写时显示拼音', '关掉后只显示字数提示，难度更高。', settings.showPinyin)}
                    ${switchRow('autoSpeak', '自动朗读', '进入每个词时自动读一遍。', settings.autoSpeak)}

                    <div class="setting-row">
                        <div class="setting-text"><strong>朗读引擎</strong><span>在线语音由服务器生成，音质更自然；失败时自动改用浏览器语音。</span></div>
                        <select class="select" id="ttsEngine" style="width:auto;min-width:190px">
                            <option value="edge" ${settings.ttsEngine !== 'browser' ? 'selected' : ''}>在线自然语音（推荐）</option>
                            <option value="browser" ${settings.ttsEngine === 'browser' ? 'selected' : ''}>浏览器自带语音</option>
                        </select>
                    </div>

                    <div class="setting-row">
                        <div class="setting-text"><strong>朗读速度</strong><span id="rate-label">${Number(settings.speechRate).toFixed(2)} 倍速</span></div>
                        <input class="range" id="speechRate" type="range" min="0.5" max="1.5" step="0.05" value="${settings.speechRate}">
                    </div>

                    <div id="edge-voice-block" ${settings.ttsEngine === 'browser' ? 'hidden' : ''}>
                        <div class="setting-row">
                            <div class="setting-text"><strong>在线中文音色</strong><span>语文听写使用。第一次生成需要联网，之后直接播放缓存。</span></div>
                            <select class="select" id="edgeZhVoice" style="width:auto;max-width:280px">
                                ${edgeVoiceOptions('zh', settings.edgeZhVoice, ttsInfo)}
                            </select>
                        </div>

                        <div class="setting-row">
                            <div class="setting-text"><strong>在线英文音色</strong><span>英语认词使用，可选美式或英式发音。</span></div>
                            <select class="select" id="edgeEnVoice" style="width:auto;max-width:280px">
                                ${edgeVoiceOptions('en', settings.edgeEnVoice, ttsInfo)}
                            </select>
                        </div>
                    </div>

                    <div id="browser-voice-block" ${settings.ttsEngine === 'browser' ? '' : 'hidden'}>
                        <div class="setting-row">
                            <div class="setting-text"><strong>浏览器中文音色</strong><span>使用浏览器朗读时，或在线语音不可用时使用。</span></div>
                            <select class="select" id="voiceURI" style="width:auto;max-width:230px">
                                ${voiceOptions('zh', settings.voiceURI)}
                            </select>
                        </div>

                        <div class="setting-row">
                            <div class="setting-text"><strong>浏览器英文音色</strong><span>英语认词的备用声音。</span></div>
                            <select class="select" id="enVoiceURI" style="width:auto;max-width:230px">
                                ${voiceOptions('en', settings.enVoiceURI)}
                            </select>
                        </div>
                    </div>

                    <div class="row wrap" style="margin-top:14px">
                        <button class="btn" id="test-voice" type="button">试听中文</button>
                        <button class="btn" id="test-en-voice" type="button">试听英文</button>
                        <span class="small muted">在线音色不同设备听到的效果一样；浏览器音色取决于设备里装的语音包。</span>
                    </div>
                </div>

                <div class="card card-pad">
                    <div class="section-head" style="margin-bottom:4px">
                        <div><h2>语音缓存</h2><p>在线语音保存在服务器上；常用的句子下次直接播放，不用重新生成。</p></div>
                    </div>

                    <div class="setting-row">
                        <div class="setting-text"><strong>保留天数</strong><span>超过这么多天没有被用到的语音会自动清理（1–3650 天）。</span></div>
                        <input class="number-input" id="ttsCacheDays" type="number" min="1" max="3650" value="${settings.ttsCacheDays}">
                    </div>
                    <div class="setting-row">
                        <div class="setting-text"><strong>磁盘上限</strong><span>缓存超过上限时，从最老的语音开始删（50–10240 MB）。</span></div>
                        <div class="row" style="gap:6px;align-items:center">
                            <input class="number-input" id="ttsCacheMaxMb" type="number" min="50" max="10240" value="${settings.ttsCacheMaxMb}">
                            <span class="small muted">MB</span>
                        </div>
                    </div>
                    <div class="setting-row" style="border-bottom:0">
                        <div class="setting-text"><strong>当前占用</strong><span id="tts-cache-info">${cacheInfoText(ttsInfo)}</span></div>
                        <button class="btn btn-sm" id="tts-clear" type="button">清空缓存</button>
                    </div>
                </div>

                <div class="card card-pad">
                    <div class="section-head" style="margin-bottom:12px">
                        <div><h2>外观</h2><p>白天用暖纸，晚上用夜读，眼睛更轻松。</p></div>
                    </div>
                    <div class="theme-picker" id="theme-picker">
                        ${THEMES.map(
                            ([key, label]) =>
                                `<button class="theme-swatch ${key} ${settings.theme === key ? 'active' : ''}" data-theme="${key}" type="button" title="${label}" aria-label="${label}"></button>`,
                        ).join('')}
                    </div>
                    <p class="small muted" style="margin:12px 0 0">当前：<strong id="theme-name">${THEMES.find(([key]) => key === settings.theme)?.[1] || '暖纸'}</strong></p>

                    <div class="divider"></div>
                    <h3 style="margin:0 0 6px;font-size:15px">小提示</h3>
                    <ul class="help-list">
                        <li>手机上可以“添加到主屏幕”，像小应用一样打开。</li>
                        <li>听写页支持触屏、鼠标和键盘：<span class="mono">←</span> / <span class="mono">→</span> 翻词。</li>
                        <li>每天完成后，第二天的复习量会自动算好。</li>
                    </ul>
                </div>

                <div class="card card-pad">
                    <div class="section-head" style="margin-bottom:10px">
                        <div><h2>记忆曲线怎么安排</h2><p>不是死记硬背，是在快忘记的时候再见一面。</p></div>
                    </div>
                    <div class="about-box">
                        <h3>间隔复习</h3>
                        <p>基础复习节点为 1、2、4、7、15、30、60、120、180 天，再根据每个词的熟练度微调。答对就拉长间隔，答错就退回两级、第二天重来。</p>
                        <h3 style="margin-top:12px">每日分配</h3>
                        <p>每天按“复习数量 + 新词数量”安排，语文和英语分别设置。先安排今天到期的复习词，再补上 3 天内到期的易错词，然后从未来词里补齐，最后加入当天的新词。新词会均匀穿插在复习词之间，避免连续出现太多生词。</p>
                        <h3 style="margin-top:12px">参考资料</h3>
                        <p>
                            Ebbinghaus, H. (1885). <i>Über das Gedächtnis</i>.<br>
                            Wozniak, P. A. (1987). <i>The SM-2 algorithm</i>.<br>
                            Cepeda, N. J., et al. (2006). Distributed practice in verbal recall tasks. <i>Psychological Bulletin</i>.<br>
                            教育部.《义务教育语文课程标准（2022 年版）》.
                        </p>
                        <p style="margin-bottom:0">这套参数是面向小学生的简化版，重点是“每天少量、经常见面”，不是追求一次记住。</p>
                    </div>
                    <div class="row wrap" style="margin-top:14px">
                        <a class="btn btn-sm" href="#/import?tab=backup">备份数据</a>
                        <a class="btn btn-sm btn-ghost" href="#/stats">看看统计</a>
                    </div>
                </div>
            </div>
        </div>`;

    async function save(patch) {
        try {
            const saved = await saveSettings(patch);
            if (patch.theme) applyTheme(saved.theme);
            toast('已保存', 'success');
            return saved;
        } catch (error) {
            toast(error.message, 'error');
            return null;
        }
    }

    function numberField(id, key, min, max) {
        const input = root.querySelector(`#${id}`);
        input.addEventListener('change', () => {
            const value = Math.min(max, Math.max(min, Number(input.value) || min));
            input.value = String(value);
            save({ [key]: value });
        });
    }

    for (const lang of ['zh', 'en']) {
        numberField(`${lang}ReviewPerDay`, `${lang}ReviewPerDay`, 0, 100);
        numberField(`${lang}NewPerDay`, `${lang}NewPerDay`, 0, 50);
        numberField(`${lang}MaxNew`, `${lang}MaxNew`, 0, 50);
    }

    root.querySelector('#mathSemester').addEventListener('change', (event) => {
        const [grade, term] = String(event.target.value)
            .split('-')
            .map((value) => Number(value));
        save({ mathGrade: grade, mathTerm: term });
    });

    const mathCount = root.querySelector('#mathDailyCount');
    const mathPreview = root.querySelector('#math-rule-preview');
    // 输入过程中只更新规则预览，失焦或按回车时再保存
    function previewMathRule() {
        const count = Math.min(30, Math.max(10, Math.round(Number(mathCount.value) || 30)));
        mathPreview.textContent = `做对 ${count} 道 · 最后连对 ${Math.min(20, count)} 道 · 最多做 ${count * 3} 道`;
        return count;
    }
    mathCount.addEventListener('input', previewMathRule);
    mathCount.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') mathCount.blur();
    });
    mathCount.addEventListener('change', async () => {
        const count = previewMathRule();
        mathCount.value = String(count);
        await save({ mathDailyCount: count });
    });

    root.querySelector('#order').addEventListener('change', (event) => save({ order: event.target.value }));

    root.querySelector('#showPinyin').addEventListener('change', (event) => save({ showPinyin: event.target.checked }));
    root.querySelector('#autoSpeak').addEventListener('change', (event) => save({ autoSpeak: event.target.checked }));

    const rate = root.querySelector('#speechRate');
    const rateLabel = root.querySelector('#rate-label');
    rate.addEventListener('input', () => {
        rateLabel.textContent = `${Number(rate.value).toFixed(2)} 倍速`;
    });
    rate.addEventListener('change', () => save({ speechRate: Number(rate.value) }));

    const engineSelect = root.querySelector('#ttsEngine');
    function syncEngineBlocks() {
        const edge = engineSelect.value !== 'browser';
        root.querySelector('#edge-voice-block').hidden = !edge;
        root.querySelector('#browser-voice-block').hidden = edge;
    }
    engineSelect.addEventListener('change', async () => {
        syncEngineBlocks();
        await save({ ttsEngine: engineSelect.value });
    });
    syncEngineBlocks();

    root.querySelector('#edgeZhVoice').addEventListener('change', (event) => save({ edgeZhVoice: event.target.value }));
    root.querySelector('#edgeEnVoice').addEventListener('change', (event) => save({ edgeEnVoice: event.target.value }));
    root.querySelector('#voiceURI').addEventListener('change', (event) => save({ voiceURI: event.target.value }));
    root.querySelector('#enVoiceURI').addEventListener('change', (event) => save({ enVoiceURI: event.target.value }));

    async function refreshTtsInfo() {
        try {
            const info = await api.get('/api/tts/info');
            const node = root.querySelector('#tts-cache-info');
            if (node) node.textContent = cacheInfoText(info);
            return info;
        } catch {
            return null;
        }
    }

    function cacheField(id, key, min, max) {
        const input = root.querySelector(`#${id}`);
        input.addEventListener('change', async () => {
            const value = Math.min(max, Math.max(min, Number(input.value) || min));
            input.value = String(value);
            const saved = await save({ [key]: value });
            if (saved) await refreshTtsInfo();
        });
    }

    cacheField('ttsCacheDays', 'ttsCacheDays', 1, 3650);
    cacheField('ttsCacheMaxMb', 'ttsCacheMaxMb', 50, 10240);

    root.querySelector('#tts-clear').addEventListener('click', async () => {
        const ok = await confirmDialog({
            title: '清空语音缓存？',
            message: '已经生成的语音会被删除，下次朗读时重新生成。词库和听写记录不受影响。',
            confirmText: '清空',
            danger: true,
        });
        if (!ok) return;
        try {
            await api.post('/api/tts/cache/clear');
            toast('已清空语音缓存', 'success');
            await refreshTtsInfo();
        } catch (error) {
            toast(error.message, 'error');
        }
    });

    root.querySelector('#test-voice').addEventListener('click', () => {
        speakFor('春天来了，柳树发芽了。', 'zh', store.settings);
    });

    root.querySelector('#test-en-voice').addEventListener('click', () => {
        speakFor('Spring is coming. The trees are green.', 'en', store.settings);
    });

    root.querySelector('#theme-picker').addEventListener('click', async (event) => {
        const button = event.target.closest('[data-theme]');
        if (!button) return;
        const theme = button.dataset.theme;
        applyTheme(theme);
        root.querySelectorAll('.theme-swatch').forEach((item) => item.classList.toggle('active', item === button));
        const name = root.querySelector('#theme-name');
        if (name) name.textContent = THEMES.find(([key]) => key === theme)?.[1] || '暖纸';
        await save({ theme });
    });

    // 声音列表有时加载较慢，先让页面可用，再补上可选声音
    loadVoices().then(() => {
        const zhSelect = root.querySelector('#voiceURI');
        if (zhSelect) zhSelect.innerHTML = voiceOptions('zh', store.settings.voiceURI);
        const enSelect = root.querySelector('#enVoiceURI');
        if (enSelect) enSelect.innerHTML = voiceOptions('en', store.settings.enVoiceURI);
    });
}
