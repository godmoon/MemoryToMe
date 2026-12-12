import { api } from '../api.js';
import {
    confirmDialog,
    escapeHtml,
    fmtClock,
    fmtDateCN,
    fmtDuration,
    pct,
    pointsEarnedHtml,
    toast,
} from '../utils.js';

const GRADES = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'];
const TERM_SUFFIX = { 1: '上', 2: '下' };

const STATUS_LABEL = {
    active: '进行中',
    completed: '已完成',
    capped: '做满上限',
    abandoned: '已放弃',
};

function gradeName(grade) {
    return GRADES[Number(grade) - 1] || `${grade} 年级`;
}

function semesterName(grade, term) {
    return `${gradeName(grade)}${TERM_SUFFIX[Number(term) === 2 ? 2 : 1]}`;
}

function ruleText(config) {
    const minCount = config.minCount ?? config.dailyCount;
    return `做够至少 <b>${minCount}</b> 道 · 连对 <b>${config.streakRequired}</b> 道可结束 · 最多做 <b>${config.maxCount}</b> 道`;
}

function semesterOptions(selectedGrade, selectedTerm) {
    const grade = Number(selectedGrade);
    const term = Number(selectedTerm) === 2 ? 2 : 1;
    const options = [];
    GRADES.forEach((name, index) => {
        const value = index + 1;
        [1, 2].forEach((item) => {
            options.push(
                `<option value="${value}-${item}" ${
                    grade === value && term === item ? 'selected' : ''
                }>${name}${TERM_SUFFIX[item]}</option>`,
            );
        });
    });
    return options.join('');
}

function statusBadge(status) {
    const cls =
        status === 'completed' ? 'badge-jade' : status === 'capped' ? 'badge-amber' : status === 'abandoned' ? 'badge' : 'badge-blue';
    return `<span class="badge ${cls}">${STATUS_LABEL[status] || status}</span>`;
}

function userAnswerText(item) {
    if (!item.userAnswer) return '（空）';
    if (item.type === 'equation') return `x = ${item.userAnswer}`;
    if (item.type === 'percent') return `${item.userAnswer}%`;
    return item.userAnswer;
}

function correctAnswerText(item) {
    const value = item.correctAnswer || '';
    if (item.type === 'equation' && value) return `x = ${value}`;
    return value;
}

function historyRow(item) {
    const correct = item.isCorrect === true;
    return `
        <div class="math-history-row ${correct ? 'ok' : 'bad'}">
            <div class="math-history-main">
                <span class="math-history-expr">${escapeHtml(item.expression)} <b>${escapeHtml(userAnswerText(item))}</b></span>
                <span class="math-history-mark" aria-label="${correct ? '正确' : '错误'}">${correct ? '✓' : '✗'}</span>
            </div>
            ${
                correct
                    ? ''
                    : `<div class="math-history-correct">正确答案：${escapeHtml(correctAnswerText(item))}</div>`
            }
        </div>`;
}

function renderHistory(items) {
    if (!items.length) {
        return `
            <div class="empty" style="padding:26px 8px">
                <div class="empty-emoji">📒</div>
                <p>做过的题会出现在这里。</p>
            </div>`;
    }

    const groups = [];
    for (const item of items) {
        const last = groups[groups.length - 1];
        if (last && last.date === item.date && last.grade === item.grade && last.term === item.term) {
            last.items.push(item);
        } else {
            groups.push({
                date: item.date,
                grade: item.grade,
                term: item.term,
                semesterLabel: item.semesterLabel,
                items: [item],
            });
        }
    }

    return groups
        .map(
            (group) => `
        <div class="math-history-group">
            <div class="math-history-head">
                <strong>${escapeHtml(fmtDateCN(group.date, false))}</strong>
                <span>${escapeHtml(group.semesterLabel || semesterName(group.grade, group.term))} · ${group.items.length} 题</span>
            </div>
            ${group.items.map(historyRow).join('')}
        </div>`,
        )
        .join('');
}

function progressHtml(session) {
    const width = session.targetCount ? Math.min(100, Math.round((session.answeredCount / session.targetCount) * 100)) : 0;
    return `
        <div class="math-progress-head">
            <div class="math-progress-text" id="math-progress-text">
                已做 <b>${session.answeredCount}</b> 道（最少 ${session.targetCount}）
                · 做对 ${session.correctCount} 道
                · 连对 <b>${session.currentStreak}</b>/${session.streakRequired}
            </div>
            <div class="row math-clock-row">
                <span class="math-clock" id="math-clock">用时 ${fmtClock(session.elapsedMs)}</span>
                <span class="badge badge-jade">${escapeHtml(
                    session.semesterLabel || semesterName(session.grade, session.term),
                )}</span>
            </div>
        </div>
        <div class="math-progress-bar"><i id="math-progress-bar" style="width:${width}%"></i></div>
        <div class="math-streak" id="math-streak">
            <span class="math-streak-label">连对</span>
            <div class="math-dots">${streakDots(session.currentStreak, session.streakRequired)}</div>
            <b>${session.currentStreak}/${session.streakRequired}</b>
        </div>`;
}

function streakDots(current, required) {
    const size = Math.max(1, Number(required) || 1);
    const filled = Math.min(size, Math.max(0, Number(current) || 0));
    return Array.from({ length: size }, (_, index) => `<i class="${index < filled ? 'on' : ''}"></i>`).join('');
}

function answerInputHtml(item) {
    if (!item) return '';
    if (item.type === 'fraction') {
        return `
            <div class="math-answer-row math-fraction-input">
                <input class="math-input math-input-sm" id="math-num" type="text" inputmode="numeric"
                    autocomplete="off" aria-label="分子" placeholder="分子">
                <span class="math-frac-bar" aria-hidden="true"></span>
                <input class="math-input math-input-sm" id="math-den" type="text" inputmode="numeric"
                    autocomplete="off" aria-label="分母" placeholder="分母">
            </div>`;
    }
    if (item.type === 'remainder') {
        return `
            <div class="math-answer-row">
                <input class="math-input math-input-md" id="math-quotient" type="text" inputmode="numeric"
                    autocomplete="off" aria-label="商" placeholder="商">
                <span class="math-ellipsis" aria-hidden="true">……</span>
                <input class="math-input math-input-md" id="math-remainder" type="text" inputmode="numeric"
                    autocomplete="off" aria-label="余数" placeholder="余数">
            </div>`;
    }
    if (item.type === 'equation') {
        return `
            <div class="math-answer-row">
                <span class="math-prefix">x =</span>
                <input class="math-input" id="math-answer" type="text" inputmode="decimal"
                    autocomplete="off" aria-label="x 的值" placeholder="填 x 的值">
            </div>`;
    }
    if (item.type === 'percent') {
        return `
            <div class="math-answer-row">
                <input class="math-input" id="math-answer" type="text" inputmode="decimal"
                    autocomplete="off" aria-label="百分数" placeholder="填数字">
                <span class="math-suffix">%</span>
            </div>`;
    }
    const allowMinus = item.type === 'negative';
    return `
        <div class="math-answer-row">
            <input class="math-input" id="math-answer" type="text"
                inputmode="${allowMinus ? 'text' : item.type === 'decimal' ? 'decimal' : 'numeric'}"
                autocomplete="off" aria-label="答案" placeholder="输入答案">
        </div>`;
}

function feedbackHtml() {
    return '<div class="math-feedback" id="math-feedback" aria-live="polite"></div>';
}

function startPanel(config) {
    return `
        <div class="math-hero card card-pad">
            <div class="math-hero-icon" aria-hidden="true">🧮</div>
            <h2>今天的数学任务还没开始</h2>
            <p class="math-hero-rule">${ruleText(config)}</p>
            <p class="small muted">可以在纸上列竖式，这里只填最后答案。错一题，连对会重新数，可能要补几道题把连对攒回来。</p>
            <button class="btn btn-primary btn-lg" id="math-start" type="button">开始今天的任务</button>
            <div class="row wrap math-hero-chips">
                <span class="chip">${escapeHtml(config.semesterLabel || semesterName(config.grade, config.term))}</span>
                <span class="chip">最少做 ${config.minCount ?? config.dailyCount} 道</span>
                <span class="chip">连对 ${config.streakRequired} 道可结束</span>
                <span class="chip">最多做 ${config.maxCount} 道</span>
            </div>
        </div>`;
}

function donePanel(session) {
    const extra = session.isExtra;
    const achieved = session.status === 'completed' || session.status === 'capped';
    const completed = session.status === 'completed';
    const title = extra ? '这一轮也做完啦' : completed ? '今天的数学任务完成啦' : '今天的数学任务做满了';
    const sub = extra
        ? `这一轮做了 ${session.answeredCount} 道，额外加练不计学习积分。`
        : completed
          ? `已做 ${session.answeredCount} 道（最少 ${session.targetCount} 道），做对 ${session.correctCount} 道，最高连对 ${session.bestStreak} 道。`
          : `已经做满 ${session.answeredCount} 道，这次也计入今天的学习积分。明天重新开始，不用把剩下的带到明天。`;
    const icon = extra ? '🎈' : completed ? '🎉' : '🌙';
    return `
        <div class="math-hero card card-pad ${achieved ? 'math-done' : 'math-capped'}">
            <div class="math-hero-icon" aria-hidden="true">${icon}</div>
            <div class="row wrap" style="justify-content:center;gap:8px">
                <h2>${title}</h2>
                ${statusBadge(session.status)}
                ${extra ? '<span class="badge badge-blue">加练</span>' : ''}
            </div>
            <p class="math-hero-rule">${sub}</p>
            <div class="math-result-grid">
                <div><strong>${session.correctCount}</strong><span>做对</span></div>
                <div><strong>${session.wrongCount}</strong><span>做错</span></div>
                <div><strong>${session.bestStreak}</strong><span>最高连对</span></div>
                <div><strong>${pct(session.accuracy)}</strong><span>正确率</span></div>
            </div>
            <p class="math-time-line">
                本次用时 <b>${escapeHtml(fmtDuration(session.elapsedMs))}</b>
                · 平均每题 <b>${escapeHtml(fmtDuration(session.averageMs))}</b>
            </p>
            ${!extra && achieved ? pointsEarnedHtml(session.points, { flat: true }) : ''}
            <p class="small muted">${escapeHtml(fmtDateCN(session.date))} · ${escapeHtml(
                session.semesterLabel || semesterName(session.grade, session.term),
            )}${extra ? ' · 加练' : ''} · 已做 ${session.answeredCount} 道</p>
            <div class="row wrap" style="justify-content:center;margin-top:10px">
                <button class="btn btn-primary" id="math-extra" type="button">再来一轮</button>
                <a class="btn" href="#/math/${session.id}">查看这次详情</a>
                <a class="btn" href="#/settings">调整数学设置</a>
            </div>
        </div>`;
}

function activePanel(session) {
    const item = session.currentItem;
    if (!item) {
        return `
            <div class="card card-pad empty">
                <div class="empty-emoji">🫠</div>
                <h3>这道题没有取到</h3>
                <p>刷新一下试试，已经答过的题不会丢。</p>
                <button class="btn btn-primary" onclick="location.reload()">刷新</button>
            </div>`;
    }
    return `
        <div class="math-task card card-pad">
            ${progressHtml(session)}
            <div class="math-question">
                <div class="eyebrow">第 ${item.position} 题</div>
                <div class="math-expression">${escapeHtml(item.expression)}</div>
                ${answerInputHtml(item)}
            </div>
            ${feedbackHtml()}
            <div class="math-actions">
                <button class="btn btn-primary btn-lg" id="math-submit" type="button">确定</button>
                <button class="btn btn-lg" id="math-next" type="button" hidden>下一题</button>
            </div>
            <p class="small muted math-hint">答对自动下一题；答错会显示正确答案，连对重新开始。</p>
        </div>`;
}

function pageShell(config, session, mainHtml, historyHtml) {
    // 进行中的任务锁定开始时的年级和学期；已完成时下拉框跟随设置，方便安排下一轮
    const grade = session?.status === 'active' ? session.grade : config.grade;
    const term = session?.status === 'active' ? session.term : config.term;
    return `
        <div class="fade-up math-page">
            <div class="section-head math-page-head">
                <div>
                    <h1 class="page-title">数学今日任务</h1>
                    <p class="page-sub">每天做一点，算得又快又准。</p>
                </div>
                <div class="row wrap math-head-actions">
                    <label class="math-grade-label" for="math-grade">学期</label>
                    <select class="select" id="math-grade">${semesterOptions(grade, term)}</select>
                </div>
            </div>
            <div class="math-layout">
                <aside class="math-history card card-pad">
                    <div class="section-head" style="margin-bottom:10px">
                        <div><h2>历史记录</h2><p>做过的题都在这里，可以上下滚动。</p></div>
                    </div>
                    <div class="math-history-list">${historyHtml}</div>
                </aside>
                <div class="math-main">${mainHtml}</div>
            </div>
        </div>`;
}

function loadingHtml() {
    return `
        <div class="page-loading">
            <div class="loader"></div>
            <p>正在准备数学题…</p>
        </div>`;
}

function errorHtml(message) {
    return `
        <div class="empty">
            <div class="empty-emoji">🫠</div>
            <h3>数学任务没有打开</h3>
            <p>${escapeHtml(message)}</p>
            <button class="btn btn-primary" onclick="location.reload()">刷新试试</button>
        </div>`;
}

function setFeedback(root, text, type = '') {
    const node = root.querySelector('#math-feedback');
    if (!node) return;
    node.textContent = text;
    node.className = `math-feedback ${type}`.trim();
}

function updateProgress(root, session) {
    const text = root.querySelector('#math-progress-text');
    if (text) {
        text.innerHTML = `已做 <b>${session.answeredCount}</b> 道（最少 ${session.targetCount}）
            · 做对 ${session.correctCount} 道
            · 连对 <b>${session.currentStreak}</b>/${session.streakRequired}`;
    }
    const bar = root.querySelector('#math-progress-bar');
    if (bar) {
        const width = session.targetCount
            ? Math.min(100, Math.round((session.answeredCount / session.targetCount) * 100))
            : 0;
        bar.style.width = `${width}%`;
    }
    const streak = root.querySelector('#math-streak');
    if (streak) {
        const dots = streak.querySelector('.math-dots');
        if (dots) dots.innerHTML = streakDots(session.currentStreak, session.streakRequired);
        const label = streak.querySelector('b');
        if (label) label.textContent = `${session.currentStreak}/${session.streakRequired}`;
    }
}

function readNumber(value) {
    const text = String(value ?? '').trim();
    return /^-?\d+$/.test(text) ? Number(text) : null;
}

function readDecimal(value) {
    const text = String(value ?? '')
        .trim()
        .replace(/[，,]/g, '.');
    return /^-?\d+(\.\d+)?$/.test(text) ? text : null;
}

function collectAnswer(root, item) {
    if (item.type === 'fraction') {
        const num = readNumber(root.querySelector('#math-num')?.value);
        const den = readNumber(root.querySelector('#math-den')?.value);
        if (num === null || den === null) return { error: '请输入整数分子和分母' };
        if (den === 0) return { error: '分母不能是 0' };
        return { answer: { num, den } };
    }
    if (item.type === 'remainder') {
        const quotient = readNumber(root.querySelector('#math-quotient')?.value);
        const remainder = readNumber(root.querySelector('#math-remainder')?.value);
        if (quotient === null || remainder === null) return { error: '请填写商和余数' };
        if (remainder < 0) return { error: '余数不能是负数' };
        return { answer: { quotient, remainder } };
    }
    const value = readDecimal(root.querySelector('#math-answer')?.value);
    if (value === null) return { error: '请输入数字' };
    return { answer: { value } };
}

function bindAnswer(root, ctx, session) {
    const item = session.currentItem;
    const submit = root.querySelector('#math-submit');
    const next = root.querySelector('#math-next');
    if (!item || !submit) return;

    // 记录当前页面节点，避免答题后的延时跳转把已经切走的其他页面覆盖掉
    const pageNode = root.querySelector('.math-page');
    const mounted = () => !!pageNode && pageNode.isConnected;
    const reload = () => {
        if (mounted()) loadPage(root, ctx, { silent: true });
    };

    // 服务端已经累计过前面几题的用时，这里接着计时，提交时停住
    const serverBase = Number(session.elapsedMs) || 0;
    let timerBase = serverBase;
    let timerStarted = performance.now();
    let timerId = null;
    let timerRunning = false;
    let frozen = false;
    const clock = root.querySelector('#math-clock');
    const paintTimer = () => {
        if (!mounted()) {
            stopTimer();
            return;
        }
        if (clock) clock.textContent = `用时 ${fmtClock(timerBase + performance.now() - timerStarted)}`;
    };
    const startTimer = () => {
        if (frozen) return;
        stopTimer();
        timerStarted = performance.now();
        timerRunning = true;
        paintTimer();
        timerId = setInterval(paintTimer, 500);
    };
    function stopTimer() {
        timerRunning = false;
        if (timerId) {
            clearInterval(timerId);
            timerId = null;
        }
    }
    // 切到后台时暂停，回来继续，别把挂机时间算成学习时间
    const onVisibility = () => {
        if (document.hidden) {
            if (!timerRunning) return;
            timerBase += performance.now() - timerStarted;
            stopTimer();
            if (clock) clock.textContent = `用时 ${fmtClock(timerBase)}`;
        } else {
            startTimer();
        }
    };
    startTimer();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(
        'hashchange',
        () => {
            stopTimer();
            document.removeEventListener('visibilitychange', onVisibility);
        },
        { once: true },
    );

    let pending = false;

    const inputs = Array.from(root.querySelectorAll('.math-input'));
    const firstInput = inputs[0];
    if (firstInput) {
        firstInput.focus();
        firstInput.select?.();
    }

    async function send() {
        if (pending) return;
        const collected = collectAnswer(root, item);
        if (collected.error) {
            setFeedback(root, collected.error, 'warn');
            firstInput?.focus();
            return;
        }
        pending = true;
        const totalElapsed = timerBase + performance.now() - timerStarted;
        const elapsedMs = Math.max(0, Math.round(totalElapsed - serverBase));
        timerBase = totalElapsed;
        stopTimer();
        frozen = true;
        if (clock) clock.textContent = `用时 ${fmtClock(timerBase)}`;
        submit.disabled = true;
        submit.textContent = '判分中…';
        inputs.forEach((input) => {
            input.disabled = true;
        });

        try {
            const result = await api.post(`/api/math/sessions/${session.id}/answer`, {
                itemId: item.id,
                answer: collected.answer,
                elapsedMs,
            });
            updateProgress(root, result.session);
            if (result.correct) {
                const done = result.session.status === 'completed';
                const capped = result.session.status === 'capped';
                const text = done
                    ? '正确！今天的任务完成啦。'
                    : capped
                      ? '正确！今天已经做满上限，也算完成今天的任务。'
                      : '正确！';
                setFeedback(root, text, 'ok');
                setTimeout(reload, done || capped ? 1100 : 850);
            } else {
                setFeedback(root, `不正确。正确答案是 ${result.expected}`, 'bad');
                submit.hidden = true;
                if (next) {
                    next.hidden = false;
                    next.textContent = result.session.status === 'capped' ? '看看今天的结果' : '下一题';
                    next.focus();
                }
            }
        } catch (error) {
            toast(error.message, 'error');
            submit.disabled = false;
            submit.textContent = '确定';
            inputs.forEach((input) => {
                input.disabled = false;
            });
            // 提交失败，从暂停的地方接着计时
            frozen = false;
            startTimer();
            if (error.status === 409) {
                setTimeout(reload, 500);
            }
        } finally {
            pending = false;
        }
    }

    submit.addEventListener('click', send);
    next?.addEventListener('click', reload);

    inputs.forEach((input, index) => {
        input.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (index < inputs.length - 1) inputs[index + 1].focus();
            else send();
        });
    });
}

function bindPage(root, ctx, today, session) {
    const select = root.querySelector('#math-grade');
    const start = root.querySelector('#math-start');

    select?.addEventListener('change', async () => {
        const [grade, term] = String(select.value)
            .split('-')
            .map((value) => Number(value));
        const active = session && session.status === 'active';
        const changed = active && (grade !== session.grade || term !== session.term);
        if (changed) {
            const ok = await confirmDialog({
                title: '换学期重新开始？',
                message: `今天正在进行${semesterName(session.grade, session.term)}的任务。换学期会结束这一组，已经答过的题会保留在历史里，确定吗？`,
                confirmText: '换学期',
                danger: true,
            });
            if (!ok) {
                select.value = `${session.grade}-${session.term}`;
                return;
            }
            let restarted = false;
            try {
                await api.post('/api/math/sessions', { grade, term, restart: true });
                restarted = true;
                await api.patch('/api/settings', { mathGrade: grade, mathTerm: term });
                await ctx.refresh();
                toast(`已换成${semesterName(grade, term)}`, 'success');
            } catch (error) {
                toast(error.message, 'error');
                if (!restarted) select.value = `${session.grade}-${session.term}`;
            }
            // 任务已经换掉时即使设置保存失败也要刷新，页面以服务端结果为准
            if (restarted && select.isConnected) await loadPage(root, ctx, { silent: true });
            return;
        }

        try {
            await api.patch('/api/settings', { mathGrade: grade, mathTerm: term });
            await ctx.refresh();
            if (session && session.status !== 'active' && (grade !== session.grade || term !== session.term)) {
                toast(`已保存，下一轮按${semesterName(grade, term)}出题`, 'success');
            }
            if (select.isConnected) await loadPage(root, ctx, { silent: true });
        } catch (error) {
            toast(error.message, 'error');
        }
    });

    start?.addEventListener('click', async () => {
        const [grade, term] = String(select?.value || `${today.config.grade}-${today.config.term}`)
            .split('-')
            .map((value) => Number(value));
        start.disabled = true;
        start.textContent = '正在准备…';
        try {
            await api.post('/api/math/sessions', { grade, term });
            if (start.isConnected) await loadPage(root, ctx, { silent: true });
        } catch (error) {
            toast(error.message, 'error');
            start.disabled = false;
            start.textContent = '开始今天的任务';
        }
    });

    const extra = root.querySelector('#math-extra');
    extra?.addEventListener('click', async () => {
        extra.disabled = true;
        extra.textContent = '正在准备…';
        try {
            await api.post('/api/math/sessions', {
                grade: session.grade,
                term: session.term,
                extra: true,
            });
            if (extra.isConnected) await loadPage(root, ctx, { silent: true });
        } catch (error) {
            toast(error.message, 'error');
            extra.disabled = false;
            extra.textContent = '再来一轮';
        }
    });

    if (session && session.status === 'active' && session.currentItem) {
        bindAnswer(root, ctx, session);
    }
}

function renderPage(root, ctx, today, historyItems) {
    const session = today.session;
    const config = today.config;
    let main;
    if (!session || session.status === 'abandoned') {
        main = startPanel(config);
    } else if (session.status === 'active') {
        main = activePanel(session);
    } else {
        main = donePanel(session);
    }

    root.innerHTML = pageShell(config, session, main, renderHistory(historyItems));
    bindPage(root, ctx, today, session);
}

async function loadPage(root, ctx, { silent = false } = {}) {
    if (!silent) root.innerHTML = loadingHtml();
    // 请求期间如果已经切到别的页面，就不要再覆盖当前内容
    const marker = silent ? root.querySelector('.math-page') : root.querySelector('.page-loading');
    const stale = () => !marker || !marker.isConnected;
    try {
        const [today, history] = await Promise.all([
            api.get('/api/math/today'),
            api.get('/api/math/history/items?limit=200'),
        ]);
        if (stale()) return;
        renderPage(root, ctx, today, history.items || []);
    } catch (error) {
        if (stale()) return;
        root.innerHTML = errorHtml(error.message);
    }
}

export async function render(root, ctx) {
    await loadPage(root, ctx);
}

export async function renderSession(root, ctx, id) {
    root.innerHTML = loadingHtml();
    const marker = root.querySelector('.page-loading');
    try {
        const data = await api.get(`/api/math/sessions/${encodeURIComponent(id)}`);
        if (!marker || !marker.isConnected) return;
        const session = data.session;
        const items = session.items || [];
        root.innerHTML = `
            <div class="fade-up math-page">
                <div class="section-head">
                    <div>
                        <h1 class="page-title">数学任务详情</h1>
                        <p class="page-sub">${escapeHtml(fmtDateCN(session.date))} · ${escapeHtml(
                            session.semesterLabel || semesterName(session.grade, session.term),
                        )}${session.isExtra ? ' · 加练' : ''}</p>
                    </div>
                    <div class="row wrap">
                        <a class="btn" href="#/math">回到今日</a>
                        ${session.status === 'active' ? '<a class="btn btn-primary" href="#/math">继续任务</a>' : ''}
                    </div>
                </div>

                <div class="card card-pad math-detail-summary">
                    <div class="section-head" style="margin-bottom:8px">
                        <div><h2>这次的结果</h2><p>${escapeHtml(session.startedAt ? new Date(session.startedAt).toLocaleString() : '')}</p></div>
                        ${statusBadge(session.status)}
                    </div>
                    <div class="math-result-grid">
                        <div><strong>${session.correctCount}</strong><span>做对</span></div>
                        <div><strong>${session.wrongCount}</strong><span>做错</span></div>
                        <div><strong>${session.bestStreak}</strong><span>最高连对</span></div>
                        <div><strong>${pct(session.accuracy)}</strong><span>正确率</span></div>
                    </div>
                    <p class="small muted" style="margin:10px 0 0">
                        已做 ${session.answeredCount} 道（最少 ${session.targetCount} 道）· 做对 ${session.correctCount} 道 · 连对要求 ${session.streakRequired} 道 · 最多 ${session.maxCount} 道
                    </p>
                    <p class="math-time-line">
                        本次用时 <b>${escapeHtml(fmtDuration(session.elapsedMs))}</b>
                        · 平均每题 <b>${escapeHtml(fmtDuration(session.averageMs))}</b>
                    </p>
                    ${
                        !session.isExtra && (session.status === 'completed' || session.status === 'capped')
                            ? pointsEarnedHtml(session.points, { flat: true })
                            : ''
                    }
                </div>

                <div class="card card-pad" style="margin-top:18px">
                    <div class="section-head" style="margin-bottom:10px">
                        <div><h2>做过的题</h2><p>错的题会显示正确答案。</p></div>
                        <span class="badge">${items.length} 题</span>
                    </div>
                    ${
                        items.length
                            ? `<div class="math-history-list math-history-detail">${items.map(historyRow).join('')}</div>`
                            : '<div class="empty" style="padding:24px 8px"><p>这次还没有答过的题。</p></div>'
                    }
                </div>
            </div>`;
    } catch (error) {
        if (!marker || !marker.isConnected) return;
        root.innerHTML = errorHtml(error.message);
    }
}
