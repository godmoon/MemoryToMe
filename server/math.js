import express from 'express';
import crypto from 'node:crypto';
import { db, getSettings } from './db.js';
import { getSubjectPoints, refreshDailyPoints } from './points.js';
import { clamp, todayStr } from './util.js';

/* ------------------------------ 基础小工具 ------------------------------ */

function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickOne(list) {
    return list[randInt(0, list.length - 1)];
}

function shuffle(list) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
        const j = randInt(0, i);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

function gcd(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y) {
        [x, y] = [y, x % y];
    }
    return x || 1;
}

function normalizeFraction(num, den) {
    if (den < 0) {
        return normalizeFraction(-num, -den);
    }
    const divisor = gcd(num, den);
    return { num: num / divisor, den: den / divisor };
}

function formatDecimal(value, maxPlaces = 4) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0';
    let text = n.toFixed(maxPlaces);
    text = text.replace(/0+$/, '').replace(/\.$/, '');
    return text === '-0' ? '0' : text;
}

function tenths(value) {
    return formatDecimal(value / 10, 1);
}

function hundredths(value) {
    return formatDecimal(value / 100, 2);
}

/* ------------------------------- 题目工厂 ------------------------------- */

function intQuestion(expression, value) {
    return {
        type: 'integer',
        expression,
        answer: { kind: 'integer', value: Math.round(value) },
    };
}

function decimalQuestion(expression, value) {
    return {
        type: 'decimal',
        expression,
        answer: { kind: 'decimal', value: formatDecimal(value) },
    };
}

function equationQuestion(expression, value, decimal = false) {
    return {
        type: 'equation',
        expression,
        answer: decimal
            ? { kind: 'decimal', value: formatDecimal(value) }
            : { kind: 'integer', value: Math.round(value) },
    };
}

function percentQuestion(expression, value) {
    return {
        type: 'percent',
        expression,
        answer: { kind: 'percent', value: formatDecimal(value) },
    };
}

function fractionQuestion(expression, num, den) {
    const f = normalizeFraction(num, den);
    if (f.den === 1) return intQuestion(expression, f.num);
    return {
        type: 'fraction',
        expression,
        answer: { kind: 'fraction', num: f.num, den: f.den },
    };
}

function remainderQuestion(expression, quotient, remainder) {
    return {
        type: 'remainder',
        expression,
        answer: { kind: 'remainder', quotient, remainder },
    };
}

/* -------------------------------- 一年级 -------------------------------- */

function g1Add20() {
    const a = randInt(2, 18);
    const b = randInt(1, 20 - a);
    return intQuestion(`${a} + ${b} =`, a + b);
}

function g1Sub20() {
    const a = randInt(3, 20);
    const b = randInt(1, a - 1);
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g1Add100() {
    const a = randInt(10, 89);
    const b = randInt(1, 100 - a);
    return intQuestion(`${a} + ${b} =`, a + b);
}

function g1Sub100() {
    const a = randInt(20, 99);
    const b = randInt(1, a - 1);
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g1Three() {
    if (Math.random() < 0.5) {
        const a = randInt(1, 8);
        const b = randInt(1, Math.min(8, 19 - a));
        const c = randInt(1, 20 - a - b);
        return intQuestion(`${a} + ${b} + ${c} =`, a + b + c);
    }
    const a = randInt(5, 15);
    const b = randInt(1, Math.min(9, 20 - a));
    const c = randInt(1, a + b - 1);
    return intQuestion(`${a} + ${b} - ${c} =`, a + b - c);
}

const GRADE_1 = [
    [4, g1Add20],
    [4, g1Sub20],
    [2, g1Add100],
    [2, g1Sub100],
    [1, g1Three],
];

/* -------------------------------- 二年级 -------------------------------- */

function g2Mul() {
    const a = randInt(2, 9);
    const b = randInt(2, 9);
    return intQuestion(`${a} × ${b} =`, a * b);
}

function g2Div() {
    const a = randInt(2, 9);
    const b = randInt(2, 9);
    return intQuestion(`${a * b} ÷ ${a} =`, b);
}

function g2Remainder() {
    const divisor = randInt(2, 9);
    const quotient = randInt(2, 9);
    const remainder = randInt(1, divisor - 1);
    const dividend = divisor * quotient + remainder;
    return remainderQuestion(`${dividend} ÷ ${divisor} =`, quotient, remainder);
}

function g2Add2() {
    const a = randInt(11, 80);
    const b = randInt(11, 99 - a);
    return intQuestion(`${a} + ${b} =`, a + b);
}

function g2Sub2() {
    const a = randInt(21, 99);
    const b = randInt(11, a - 1);
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g2AddSub3() {
    if (Math.random() < 0.5) {
        const a = randInt(100, 899);
        const b = randInt(100, 999);
        return intQuestion(`${a} + ${b} =`, a + b);
    }
    const a = randInt(200, 999);
    const b = randInt(100, a - 1);
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g2Round() {
    const unit = pickOne([100, 1000]);
    const maxUnits = unit === 1000 ? 5 : 8;
    const a = randInt(1, maxUnits) * unit;
    const b = randInt(1, maxUnits) * unit;
    if (Math.random() < 0.5) {
        return intQuestion(`${a} + ${b} =`, a + b);
    }
    const big = Math.max(a, b);
    const small = Math.min(a, b);
    return intQuestion(`${big} - ${small} =`, big - small);
}

function g2Mixed() {
    const a = randInt(2, 9);
    const b = randInt(2, 9);
    if (Math.random() < 0.5) {
        const c = randInt(1, 20);
        return intQuestion(`${a} × ${b} + ${c} =`, a * b + c);
    }
    const c = randInt(1, Math.max(1, a * b - 1));
    return intQuestion(`${a} × ${b} - ${c} =`, a * b - c);
}

const GRADE_2 = [
    [5, g2Mul],
    [4, g2Div],
    [2, g2Remainder],
    [4, g2Add2],
    [4, g2Sub2],
    [3, g2AddSub3],
    [2, g2Round],
    [3, g2Mixed],
];

/* -------------------------------- 三年级 -------------------------------- */

function g3Mul1() {
    const a = randInt(12, 999);
    const b = randInt(2, 9);
    return intQuestion(`${a} × ${b} =`, a * b);
}

function g3Mul2() {
    const a = randInt(11, 99);
    const b = randInt(11, 99);
    return intQuestion(`${a} × ${b} =`, a * b);
}

function g3Div1() {
    const divisor = randInt(2, 9);
    const quotient = randInt(12, Math.floor(999 / divisor));
    return intQuestion(`${divisor * quotient} ÷ ${divisor} =`, quotient);
}

function g3DivRemainder() {
    const divisor = randInt(2, 9);
    const quotient = randInt(12, Math.floor((999 - 1) / divisor));
    const remainder = randInt(1, divisor - 1);
    return remainderQuestion(`${divisor * quotient + remainder} ÷ ${divisor} =`, quotient, remainder);
}

function g3AddSub() {
    if (Math.random() < 0.5) {
        const a = randInt(100, 8999);
        const b = randInt(100, 9999 - a);
        return intQuestion(`${a} + ${b} =`, a + b);
    }
    const a = randInt(200, 9999);
    const b = randInt(100, a - 1);
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g3FractionSame() {
    const den = randInt(3, 10);
    if (Math.random() < 0.5) {
        const n1 = randInt(1, den - 2);
        const n2 = randInt(1, den - n1 - 1);
        return fractionQuestion(`${n1}/${den} + ${n2}/${den} =`, n1 + n2, den);
    }
    const n1 = randInt(2, den - 1);
    const n2 = randInt(1, n1 - 1);
    return fractionQuestion(`${n1}/${den} - ${n2}/${den} =`, n1 - n2, den);
}

function g3Decimal1() {
    if (Math.random() < 0.5) {
        const a = randInt(1, 490);
        const b = randInt(1, 509);
        return decimalQuestion(`${tenths(a)} + ${tenths(b)} =`, (a + b) / 10);
    }
    const a = randInt(20, 999);
    const b = randInt(1, a - 1);
    return decimalQuestion(`${tenths(a)} - ${tenths(b)} =`, (a - b) / 10);
}

function g3Mixed() {
    const kind = randInt(1, 4);
    if (kind === 1) {
        const a = randInt(10, 50);
        const b = randInt(2, 9);
        const c = randInt(2, 9);
        return intQuestion(`${a} + ${b} × ${c} =`, a + b * c);
    }
    if (kind === 2) {
        const b = randInt(2, 9);
        const c = randInt(2, 9);
        const a = b * c + randInt(1, 20);
        return intQuestion(`${a} - ${b} × ${c} =`, a - b * c);
    }
    if (kind === 3) {
        const a = randInt(2, 20);
        const b = randInt(2, 20);
        const c = randInt(2, 9);
        return intQuestion(`(${a} + ${b}) × ${c} =`, (a + b) * c);
    }
    const c = randInt(2, 9);
    const q = randInt(2, 12);
    const b = randInt(1, 20);
    const a = b + c * q;
    return intQuestion(`(${a} - ${b}) ÷ ${c} =`, q);
}

const GRADE_3 = [
    [5, g3Mul1],
    [4, g3Mul2],
    [5, g3Div1],
    [3, g3DivRemainder],
    [4, g3AddSub],
    [2, g3FractionSame],
    [3, g3Decimal1],
    [4, g3Mixed],
];

/* -------------------------------- 四年级 -------------------------------- */

function g4Mul3x2() {
    const a = randInt(100, 999);
    const b = randInt(11, 99);
    return intQuestion(`${a} × ${b} =`, a * b);
}

function g4Div2() {
    const divisor = randInt(11, 99);
    const quotient = randInt(11, 99);
    if (Math.random() < 0.35) {
        const remainder = randInt(1, divisor - 1);
        return remainderQuestion(`${divisor * quotient + remainder} ÷ ${divisor} =`, quotient, remainder);
    }
    return intQuestion(`${divisor * quotient} ÷ ${divisor} =`, quotient);
}

function g4Mixed() {
    const kind = randInt(1, 4);
    if (kind === 1) {
        const a = randInt(10, 200);
        const b = randInt(2, 20);
        const c = randInt(2, 20);
        return intQuestion(`${a} + ${b} × ${c} =`, a + b * c);
    }
    if (kind === 2) {
        const a = randInt(10, 50);
        const b = randInt(2, 20);
        const c = randInt(1, 50);
        return intQuestion(`(${a} + ${b}) × ${c} =`, (a + b) * c);
    }
    if (kind === 3) {
        const b = randInt(2, 9);
        const q = randInt(10, 50);
        const c = randInt(1, 50);
        return intQuestion(`${b * q} ÷ ${b} + ${c} =`, q + c);
    }
    const a = randInt(30, 80);
    const b = randInt(10, a - 1);
    const c = randInt(2, 9);
    return intQuestion(`(${a} - ${b}) × ${c} =`, (a - b) * c);
}

function g4Simple() {
    const kind = randInt(1, 6);
    if (kind === 1) {
        const c = randInt(2, 9);
        return intQuestion(`25 × 4 × ${c} =`, 100 * c);
    }
    if (kind === 2) {
        const c = randInt(2, 9);
        return intQuestion(`125 × 8 × ${c} =`, 1000 * c);
    }
    if (kind === 3) {
        const a = randInt(11, 99);
        return intQuestion(`${a} × 101 =`, a * 101);
    }
    if (kind === 4) {
        const a = randInt(11, 99);
        return intQuestion(`${a} × 99 =`, a * 99);
    }
    if (kind === 5) {
        const a = randInt(11, 99);
        return intQuestion(`102 × ${a} =`, 102 * a);
    }
    const a = randInt(2, 9);
    return intQuestion(`${a} × 25 × 4 =`, a * 100);
}

function g4Decimal() {
    if (Math.random() < 0.55) {
        const a = randInt(1, 4999);
        const b = randInt(1, 4999);
        return decimalQuestion(`${hundredths(a)} + ${hundredths(b)} =`, (a + b) / 100);
    }
    const a = randInt(100, 9999);
    const b = randInt(1, a - 1);
    return decimalQuestion(`${hundredths(a)} - ${hundredths(b)} =`, (a - b) / 100);
}

function g4Big() {
    const unit = pickOne([10000, 1000000]);
    const maxUnits = unit === 10000 ? 4999 : 49;
    const a = randInt(11, maxUnits) * unit;
    const b = randInt(11, maxUnits) * unit;
    if (Math.random() < 0.5) {
        return intQuestion(`${a} + ${b} =`, a + b);
    }
    const big = Math.max(a, b);
    const small = Math.min(a, b);
    return intQuestion(`${big} - ${small} =`, big - small);
}

const GRADE_4 = [
    [4, g4Mul3x2],
    [4, g4Div2],
    [5, g4Mixed],
    [3, g4Simple],
    [4, g4Decimal],
    [2, g4Big],
];

/* -------------------------------- 五年级 -------------------------------- */

function g5DecimalMul() {
    const a = randInt(11, 99);
    const b = randInt(11, 99);
    return decimalQuestion(`${tenths(a)} × ${tenths(b)} =`, (a * b) / 100);
}

function g5DecimalDiv() {
    const divisor = pickOne([0.2, 0.25, 0.4, 0.5, 0.8, 2, 2.5, 4, 5, 8, 10]);
    const quotient = randInt(2, 50);
    const dividend = Number((divisor * quotient).toFixed(4));
    return decimalQuestion(`${formatDecimal(dividend)} ÷ ${formatDecimal(divisor)} =`, quotient);
}

function g5FractionAdd() {
    const den1 = randInt(2, 12);
    const den2 = randInt(2, 12);
    const n1 = randInt(1, den1 - 1);
    const n2 = randInt(1, den2 - 1);
    return fractionQuestion(`${n1}/${den1} + ${n2}/${den2} =`, n1 * den2 + n2 * den1, den1 * den2);
}

function g5FractionSub() {
    // 被减数至少要比 1 小，且分母至少为 3，避免出现 2/2 这种别扭的写法
    const den1 = randInt(3, 12);
    const den2 = randInt(2, 12);
    const n1 = randInt(2, den1 - 1);
    const n2 = randInt(1, den2 - 1);
    const left = n1 * den2;
    const right = n2 * den1;
    if (left <= right) return g5FractionAdd();
    return fractionQuestion(`${n1}/${den1} - ${n2}/${den2} =`, left - right, den1 * den2);
}

function g5Equation() {
    const kind = randInt(1, 4);
    if (kind === 1) {
        const a = randInt(1, 20);
        const x = randInt(1, 30);
        return equationQuestion(`x + ${a} = ${a + x}`, x);
    }
    if (kind === 2) {
        const a = randInt(1, 20);
        const x = randInt(a, 50);
        return equationQuestion(`x - ${a} = ${x - a}`, x);
    }
    if (kind === 3) {
        const a = randInt(2, 9);
        const x = randInt(2, 20);
        return equationQuestion(`${a}x = ${a * x}`, x);
    }
    const a = randInt(2, 9);
    const b = randInt(2, 20);
    return equationQuestion(`x ÷ ${a} = ${b}`, a * b);
}

function g5EquationDecimal() {
    const a = randInt(1, 99);
    const x = randInt(1, 99);
    return equationQuestion(`x + ${tenths(a)} = ${formatDecimal((a + x) / 10)}`, (a + x) / 10 - a / 10, true);
}

function g5Mixed() {
    const kind = randInt(1, 3);
    const a = randInt(1, 99);
    const b = randInt(1, 99);
    if (kind === 1) {
        const c = randInt(2, 9);
        return decimalQuestion(`${tenths(a)} × ${c} + ${tenths(b)} =`, (a * c) / 10 + b / 10);
    }
    if (kind === 2) {
        const c = randInt(2, 9);
        return decimalQuestion(`(${tenths(a)} + ${tenths(b)}) × ${c} =`, ((a + b) / 10) * c);
    }
    const c = randInt(2, 9);
    return decimalQuestion(`${tenths(a)} × ${tenths(b)} + ${c} =`, (a * b) / 100 + c);
}

const GRADE_5 = [
    [5, g5DecimalMul],
    [5, g5DecimalDiv],
    [4, g5FractionAdd],
    [4, g5FractionSub],
    [4, g5Equation],
    [2, g5EquationDecimal],
    [4, g5Mixed],
];

/* -------------------------------- 六年级 -------------------------------- */

function g6FractionMul() {
    const den1 = randInt(2, 12);
    const den2 = randInt(2, 12);
    const n1 = randInt(1, den1 - 1);
    const n2 = randInt(1, den2 - 1);
    return fractionQuestion(`${n1}/${den1} × ${n2}/${den2} =`, n1 * n2, den1 * den2);
}

function g6FractionDiv() {
    const den1 = randInt(2, 12);
    const den2 = randInt(2, 12);
    const n1 = randInt(1, den1 - 1);
    const n2 = randInt(1, den2 - 1);
    return fractionQuestion(`${n1}/${den1} ÷ ${n2}/${den2} =`, n1 * den2, den1 * n2);
}

function g6FractionMixed() {
    const den1 = randInt(2, 10);
    const den2 = randInt(2, 10);
    const den3 = randInt(2, 10);
    const n1 = randInt(1, den1 - 1);
    const n2 = randInt(1, den2 - 1);
    const n3 = randInt(1, den3 - 1);
    if (Math.random() < 0.5) {
        // a/b + c/d × e/f
        const num = n1 * den2 * den3 + n2 * n3 * den1;
        const den = den1 * den2 * den3;
        return fractionQuestion(`${n1}/${den1} + ${n2}/${den2} × ${n3}/${den3} =`, num, den);
    }
    // (a/b + c/d) × e/f
    const num = (n1 * den2 + n2 * den1) * n3;
    const den = den1 * den2 * den3;
    return fractionQuestion(`(${n1}/${den1} + ${n2}/${den2}) × ${n3}/${den3} =`, num, den);
}

function g6PercentOf() {
    const base = pickOne([20, 40, 50, 60, 80, 100, 120, 200, 250, 400]);
    const percent = pickOne([5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 80, 90]);
    return decimalQuestion(`${base} × ${percent}% =`, (base * percent) / 100);
}

function g6PercentRate() {
    const base = pickOne([20, 25, 40, 50, 80, 100, 200]);
    const percent = pickOne([10, 20, 25, 50, 75, 80]);
    const part = (base * percent) / 100;
    return percentQuestion(`(${formatDecimal(part)} ÷ ${base}) × 100% =`, percent);
}

function g6Ratio() {
    const k = randInt(1, 10);
    const b = randInt(2, 12);
    let c = randInt(2, 12);
    // 两个比的后项相同会让题目过于简单，换一个
    while (c === b) c = randInt(2, 12);
    const x = k * b;
    const a = k * c;
    return equationQuestion(`x : ${a} = ${b} : ${c}`, x);
}

function g6Circle() {
    const r = randInt(1, 10);
    if (Math.random() < 0.5) {
        return decimalQuestion(`2 × 3.14 × ${r} =`, 2 * 3.14 * r);
    }
    return decimalQuestion(`3.14 × ${r} × ${r} =`, 3.14 * r * r);
}

function g6Negative() {
    const kind = randInt(1, 3);
    const a = randInt(1, 20);
    const b = randInt(1, 20);
    if (kind === 1) {
        return {
            type: 'negative',
            expression: `-${a} + ${b} =`,
            answer: { kind: 'integer', value: b - a },
        };
    }
    if (kind === 2) {
        return {
            type: 'negative',
            expression: `${a} - ${a + b} =`,
            answer: { kind: 'integer', value: -b },
        };
    }
    return {
        type: 'negative',
        expression: `-${a} - ${b} =`,
        answer: { kind: 'integer', value: -(a + b) },
    };
}

const GRADE_6 = [
    [5, g6FractionMul],
    [5, g6FractionDiv],
    [4, g6FractionMixed],
    [4, g6PercentOf],
    [2, g6PercentRate],
    [3, g6Ratio],
    [3, g6Circle],
    [3, g6Negative],
];

const GENERATORS = {
    1: GRADE_1,
    2: GRADE_2,
    3: GRADE_3,
    4: GRADE_4,
    5: GRADE_5,
    6: GRADE_6,
};

function weightedQuestion(grade) {
    const list = GENERATORS[grade] || GENERATORS[3];
    const total = list.reduce((sum, [weight]) => sum + weight, 0);
    let value = Math.random() * total;
    for (const [weight, make] of list) {
        if (value < weight) return make();
        value -= weight;
    }
    return list[list.length - 1][1]();
}

/**
 * 生成一次任务的全部题目。先按题型权重随机出题，再做表达式去重。
 * 同一天最多会用到 3 倍日题量，所以这里一次生成足够多的题。
 */
export function generateQuestions(grade, count) {
    const target = Math.max(1, Math.round(Number(count) || 0));
    const questions = [];
    const seen = new Set();
    const attempts = target * 60;
    for (let i = 0; i < attempts && questions.length < target; i += 1) {
        const question = weightedQuestion(grade);
        if (!question) continue;
        if (seen.has(question.expression)) continue;
        seen.add(question.expression);
        questions.push(question);
    }
    // 极端情况下题目池不够大，允许少量重复，保证任务能开始
    while (questions.length < target) {
        const question = weightedQuestion(grade);
        if (!question) break;
        questions.push(question);
    }
    return shuffle(questions);
}

/* ------------------------------ 答案显示与判分 ---------------------------- */

export function answerText(answer) {
    if (!answer) return '';
    if (answer.kind === 'fraction') return `${answer.num}/${answer.den}`;
    if (answer.kind === 'remainder') return `${answer.quotient}……${answer.remainder}`;
    if (answer.kind === 'percent') return `${answer.value}%`;
    return String(answer.value);
}

function parseUserAnswer(answer) {
    if (!answer || typeof answer !== 'object') {
        return { ok: false, message: '请输入答案' };
    }
    if (answer.den !== undefined || answer.num !== undefined) {
        const num = Number(answer.num);
        const den = Number(answer.den);
        if (!Number.isInteger(num) || !Number.isInteger(den) || den === 0) {
            return { ok: false, message: '请输入正确的分数' };
        }
        return { ok: true, kind: 'fraction', num, den, text: `${num}/${den}` };
    }
    if (answer.quotient !== undefined || answer.remainder !== undefined) {
        const quotient = Number(answer.quotient);
        const remainder = Number(answer.remainder);
        if (!Number.isInteger(quotient) || !Number.isInteger(remainder) || remainder < 0) {
            return { ok: false, message: '请输入正确的商和余数' };
        }
        return {
            ok: true,
            kind: 'remainder',
            quotient,
            remainder,
            text: `${quotient}……${remainder}`,
        };
    }
    const raw = String(answer.value ?? '')
        .trim()
        .replace(/[，,]/g, '.')
        .replace(/%$/, '')
        .trim();
    if (!/^-?\d+(\.\d+)?$/.test(raw)) {
        return { ok: false, message: '请输入数字' };
    }
    return { ok: true, kind: 'number', value: Number(raw), text: raw };
}

function sameNumber(a, b) {
    return Math.abs(Number(a) - Number(b)) < 1e-9;
}

export function checkAnswer(expected, userAnswer) {
    const parsed = parseUserAnswer(userAnswer);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    if (expected.kind === 'fraction') {
        if (parsed.kind !== 'fraction') {
            return { ok: false, message: '请按分数填写' };
        }
        return {
            ok: true,
            correct: expected.num * parsed.den === parsed.num * expected.den,
            text: parsed.text,
        };
    }
    if (expected.kind === 'remainder') {
        if (parsed.kind !== 'remainder') {
            return { ok: false, message: '请填写商和余数' };
        }
        return {
            ok: true,
            correct: parsed.quotient === expected.quotient && parsed.remainder === expected.remainder,
            text: parsed.text,
        };
    }
    if (parsed.kind !== 'number') {
        return { ok: false, message: '请输入数字' };
    }
    return { ok: true, correct: sameNumber(expected.value, parsed.value), text: parsed.text };
}

/* ------------------------------- 数据访问 ------------------------------- */

function mathRule(dailyCount) {
    const targetCount = Math.min(30, Math.max(10, Math.round(Number(dailyCount) || 30)));
    return {
        targetCount,
        streakRequired: Math.min(20, targetCount),
        maxCount: targetCount * 3,
    };
}

function sessionFromRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        date: row.date,
        grade: row.grade,
        status: row.status,
        targetCount: row.target_count,
        streakRequired: row.streak_required,
        maxCount: row.max_count,
        answeredCount: row.answered_count,
        correctCount: row.correct_count,
        wrongCount: row.wrong_count,
        currentStreak: row.current_streak,
        bestStreak: row.best_streak,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        elapsedMs: row.elapsed_ms,
    };
}

function itemFromRow(row) {
    return {
        id: row.id,
        sessionId: row.session_id,
        position: row.position,
        type: row.type,
        expression: row.expression,
        answer: safeAnswer(row.answer_json),
        userAnswer: row.user_answer,
        isCorrect: row.is_correct === null ? null : !!row.is_correct,
        answeredAt: row.answered_at,
        elapsedMs: row.elapsed_ms,
    };
}

function safeAnswer(text) {
    try {
        return JSON.parse(text);
    } catch {
        return { kind: 'integer', value: 0 };
    }
}

function getSessionRow(id) {
    return db.prepare('SELECT * FROM math_sessions WHERE id = ?').get(String(id));
}

function getAnsweredItems(sessionId) {
    return db
        .prepare(
            'SELECT * FROM math_items WHERE session_id = ? AND is_correct IS NOT NULL ORDER BY position ASC',
        )
        .all(sessionId)
        .map(itemFromRow);
}

function getCurrentItem(sessionId) {
    const row = db
        .prepare('SELECT * FROM math_items WHERE session_id = ? AND is_correct IS NULL ORDER BY position ASC LIMIT 1')
        .get(sessionId);
    return row ? itemFromRow(row) : null;
}

function findActiveSession(date) {
    return db
        .prepare("SELECT * FROM math_sessions WHERE date = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1")
        .get(date);
}

function findLatestSession(date) {
    return db
        .prepare('SELECT * FROM math_sessions WHERE date = ? ORDER BY started_at DESC LIMIT 1')
        .get(date);
}

function sessionSummary(row) {
    const session = sessionFromRow(row);
    if (!session) return null;
    const total = session.answeredCount;
    return {
        ...session,
        accuracy: total ? Math.round((session.correctCount / total) * 100) : null,
        averageMs: total ? Math.round((session.elapsedMs || 0) / total) : 0,
        remainingCorrect: Math.max(0, session.targetCount - session.correctCount),
        remainingStreak: Math.max(0, session.streakRequired - session.currentStreak),
        finished: session.status !== 'active',
        // 当天第一次完成任务后才有积分；做到上限（capped）不算完成
        points: session.status === 'completed' ? getSubjectPoints('math', session.date) : null,
    };
}

function itemPayload(item) {
    if (!item) return null;
    const payload = {
        id: item.id,
        position: item.position,
        type: item.type,
        expression: item.expression,
        userAnswer: item.userAnswer || '',
        isCorrect: item.isCorrect,
        answeredAt: item.answeredAt,
        elapsedMs: item.elapsedMs || 0,
    };
    if (item.isCorrect !== null) payload.correctAnswer = answerText(item.answer);
    return payload;
}

function sessionPayload(row) {
    const summary = sessionSummary(row);
    if (!summary) return null;
    return {
        ...summary,
        items: getAnsweredItems(row.id).map(itemPayload),
        currentItem: row.status === 'active' ? itemPayload(getCurrentItem(row.id)) : null,
    };
}

function createSession(grade, rule) {
    const questions = generateQuestions(grade, rule.maxCount);
    if (questions.length < rule.maxCount) {
        throw new Error('题目生成失败，请稍后重试');
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        db.prepare(
            `INSERT INTO math_sessions
             (id, date, grade, status, target_count, streak_required, max_count,
              answered_count, correct_count, wrong_count, current_streak, best_streak, started_at)
             VALUES (?, ?, ?, 'active', ?, ?, ?, 0, 0, 0, 0, 0, ?)`,
        ).run(id, todayStr(), grade, rule.targetCount, rule.streakRequired, rule.maxCount, now);

        const insertItem = db.prepare(
            `INSERT INTO math_items (session_id, position, type, expression, answer_json)
             VALUES (?, ?, ?, ?, ?)`,
        );
        questions.forEach((question, index) => {
            insertItem.run(id, index + 1, question.type, question.expression, JSON.stringify(question.answer));
        });
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
    return getSessionRow(id);
}

/* --------------------------------- 接口 --------------------------------- */

export const mathApi = express.Router();

function wrap(handler) {
    return (req, res, next) => {
        try {
            const result = handler(req, res, next);
            if (result && typeof result.then === 'function') result.catch(next);
        } catch (error) {
            next(error);
        }
    };
}

function fail(res, status, message) {
    return res.status(status).json({ error: message });
}

mathApi.get(
    '/today',
    wrap((req, res) => {
        const settings = getSettings();
        const grade = clamp(settings.mathGrade, 1, 6);
        const today = todayStr();
        const active = findActiveSession(today);
        const latest = active || findLatestSession(today);
        const rule = mathRule(settings.mathDailyCount);
        res.json({
            config: {
                grade,
                dailyCount: rule.targetCount,
                streakRequired: rule.streakRequired,
                maxCount: rule.maxCount,
            },
            session: latest ? sessionPayload(latest) : null,
        });
    }),
);

mathApi.post(
    '/sessions',
    wrap((req, res) => {
        const body = req.body || {};
        const settings = getSettings();
        const grade = clamp(body.grade ?? settings.mathGrade, 1, 6);
        const restart = body.restart === true;
        const today = todayStr();
        const active = findActiveSession(today);

        if (active) {
            if (active.grade === grade && !restart) {
                return res.json({ session: sessionPayload(active) });
            }
            if (!restart) {
                return res.status(409).json({
                    error: '今天已经有进行中的任务',
                    session: sessionPayload(active),
                });
            }
            db.prepare("UPDATE math_sessions SET status = 'abandoned', finished_at = ? WHERE id = ?").run(
                new Date().toISOString(),
                active.id,
            );
        }

        const latest = findLatestSession(today);
        if (latest && latest.status !== 'abandoned' && !restart) {
            return res.json({ session: sessionPayload(latest), alreadyDone: true });
        }

        const rule = mathRule(settings.mathDailyCount);
        const row = createSession(grade, rule);
        res.json({ session: sessionPayload(row) });
    }),
);

mathApi.get(
    '/sessions/:id',
    wrap((req, res) => {
        const row = getSessionRow(req.params.id);
        if (!row) return fail(res, 404, '这次数学任务不存在');
        res.json({ session: sessionPayload(row) });
    }),
);

mathApi.post(
    '/sessions/:id/answer',
    wrap((req, res) => {
        const body = req.body || {};
        const sessionId = String(req.params.id);
        const itemId = Number(body.itemId);
        if (!Number.isInteger(itemId)) return fail(res, 400, '缺少题目编号');

        const elapsedMs = clamp(body.elapsedMs ?? 0, 0, 3600000);
        db.exec('BEGIN IMMEDIATE');
        let outcome;
        try {
            const session = getSessionRow(sessionId);
            if (!session) {
                db.exec('ROLLBACK');
                return fail(res, 404, '这次数学任务不存在');
            }
            if (session.status !== 'active') {
                db.exec('ROLLBACK');
                return fail(res, 409, '这次任务已经结束了');
            }
            const item = db
                .prepare('SELECT * FROM math_items WHERE id = ? AND session_id = ?')
                .get(itemId, sessionId);
            if (!item) {
                db.exec('ROLLBACK');
                return fail(res, 404, '这道题不存在');
            }
            if (item.is_correct !== null) {
                db.exec('ROLLBACK');
                return fail(res, 409, '这道题已经答过了');
            }

            const expected = safeAnswer(item.answer_json);
            const checked = checkAnswer(expected, body.answer);
            if (!checked.ok) {
                db.exec('ROLLBACK');
                return fail(res, 400, checked.message);
            }

            const now = new Date().toISOString();
            const correct = checked.correct;
            const currentStreak = correct ? session.current_streak + 1 : 0;
            const correctCount = session.correct_count + (correct ? 1 : 0);
            const wrongCount = session.wrong_count + (correct ? 0 : 1);
            const answeredCount = session.answered_count + 1;
            const bestStreak = Math.max(session.best_streak, currentStreak);

            let status = 'active';
            if (correctCount >= session.target_count && currentStreak >= session.streak_required) {
                status = 'completed';
            } else if (answeredCount >= session.max_count) {
                status = 'capped';
            }

            db.prepare(
                `UPDATE math_items
                 SET user_answer = ?, is_correct = ?, answered_at = ?, elapsed_ms = ?
                 WHERE id = ?`,
            ).run(checked.text, correct ? 1 : 0, now, elapsedMs, itemId);

            db.prepare(
                `UPDATE math_sessions
                 SET status = ?, answered_count = ?, correct_count = ?, wrong_count = ?,
                     current_streak = ?, best_streak = ?, elapsed_ms = elapsed_ms + ?,
                     finished_at = ?
                 WHERE id = ?`,
            ).run(
                status,
                answeredCount,
                correctCount,
                wrongCount,
                currentStreak,
                bestStreak,
                elapsedMs,
                status === 'active' ? null : now,
                sessionId,
            );

            db.exec('COMMIT');
            // 完成当天任务才发积分，做到上限不算
            if (status === 'completed') refreshDailyPoints(session.date, 'math');
            outcome = {
                correct,
                expected: answerText(expected),
                session: sessionPayload(getSessionRow(sessionId)),
            };
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        res.json(outcome);
    }),
);

mathApi.get(
    '/history',
    wrap((req, res) => {
        const limit = clamp(req.query.limit ?? 20, 1, 100);
        const offset = clamp(req.query.offset ?? 0, 0, 100000);
        const rows = db
            .prepare(
                `SELECT * FROM math_sessions
                 WHERE answered_count > 0
                 ORDER BY date DESC, started_at DESC
                 LIMIT ? OFFSET ?`,
            )
            .all(limit, offset);
        const total = db.prepare('SELECT COUNT(*) AS n FROM math_sessions WHERE answered_count > 0').get().n;
        res.json({ sessions: rows.map(sessionSummary), total });
    }),
);

mathApi.get(
    '/history/items',
    wrap((req, res) => {
        const limit = clamp(req.query.limit ?? 30, 1, 200);
        const offset = clamp(req.query.offset ?? 0, 0, 100000);
        const rows = db
            .prepare(
                `SELECT i.*, s.date AS session_date, s.grade AS session_grade, s.status AS session_status
                 FROM math_items i
                 JOIN math_sessions s ON s.id = i.session_id
                 WHERE i.is_correct IS NOT NULL
                 ORDER BY i.answered_at DESC, i.id DESC
                 LIMIT ? OFFSET ?`,
            )
            .all(limit, offset);
        res.json({
            items: rows.map((row) => {
                const item = itemFromRow(row);
                return {
                    ...itemPayload(item),
                    sessionId: row.session_id,
                    date: row.session_date,
                    grade: row.session_grade,
                    sessionStatus: row.session_status,
                };
            }),
        });
    }),
);

