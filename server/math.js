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

function g1Sub20Borrow() {
    const a = randInt(11, 18);
    const b = randInt(a - 9, 9);
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g1Add10() {
    const a = randInt(1, 9);
    const b = randInt(1, 10 - a);
    return intQuestion(`${a} + ${b} =`, a + b);
}

function g1Sub10() {
    const a = randInt(2, 10);
    const b = randInt(1, a - 1);
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g1Add20Carry() {
    const a = randInt(2, 9);
    const b = randInt(Math.max(2, 11 - a), 9);
    return intQuestion(`${a} + ${b} =`, a + b);
}

function g1Tens() {
    if (Math.random() < 0.5) {
        const a = randInt(1, 8) * 10;
        const b = randInt(1, (100 - a) / 10) * 10;
        return intQuestion(`${a} + ${b} =`, a + b);
    }
    const a = randInt(2, 9) * 10;
    const b = randInt(1, a / 10 - 1) * 10;
    return intQuestion(`${a} - ${b} =`, a - b);
}

function g1Money() {
    const a = randInt(1, 9);
    const b = randInt(1, 9);
    return intQuestion(`${a}元${b}角 = （）角`, a * 10 + b);
}

// 一年级上册：1~5、6~10 的认识和加减法，20 以内的进位加法
const SEMESTER_1_1 = [
    [4, g1Add10],
    [4, g1Sub10],
    [4, g1Add20Carry],
    [1, g1Three],
];

// 一年级下册：20 以内退位减法，100 以内数的认识与加减法（一）
const SEMESTER_1_2 = [
    [5, g1Sub20Borrow],
    [3, g1Add100],
    [3, g1Sub100],
    [3, g1Tens],
    [2, g1Money],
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

function g2Length() {
    const kind = randInt(1, 3);
    if (kind === 1) {
        const a = randInt(1, 9);
        return intQuestion(`${a}米 = （）厘米`, a * 100);
    }
    if (kind === 2) {
        const a = randInt(1, 9);
        return intQuestion(`${a}厘米 = （）毫米`, a * 10);
    }
    const a = randInt(1, 9) * 10;
    return intQuestion(`${a}毫米 = （）厘米`, a / 10);
}

function g2Time() {
    const kind = randInt(1, 3);
    if (kind === 1) {
        const a = randInt(1, 9);
        return intQuestion(`${a}时 = （）分`, a * 60);
    }
    const a = randInt(1, 5);
    const b = randInt(1, 5) * 10;
    if (kind === 2) {
        return intQuestion(`${a}时${b}分 = （）分`, a * 60 + b);
    }
    return intQuestion(`${a}分${b}秒 = （）秒`, a * 60 + b);
}

// 二年级上册：100 以内加减法（二）、表内乘法、长度单位、认识时间
const SEMESTER_2_1 = [
    [5, g2Add2],
    [5, g2Sub2],
    [5, g2Mul],
    [2, g2Length],
    [2, g2Time],
];

// 二年级下册：表内除法、有余数除法、混合运算、万以内数的认识
const SEMESTER_2_2 = [
    [5, g2Div],
    [2, g2Remainder],
    [4, g2Mixed],
    [4, g2AddSub3],
    [2, g2Round],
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

function g3Perimeter() {
    const a = randInt(2, 20);
    const b = randInt(2, 20);
    return intQuestion(`(${a} + ${b}) × 2 =`, (a + b) * 2);
}

function g3TimeCalc() {
    if (Math.random() < 0.5) {
        const a = randInt(2, 9);
        return intQuestion(`${a}分 = （）秒`, a * 60);
    }
    const a = randInt(2, 5);
    return intQuestion(`${a}时 = （）分`, a * 60);
}

function g3Double() {
    const a = randInt(2, 20);
    const b = randInt(2, 9);
    return intQuestion(`${a} 的 ${b} 倍 =`, a * b);
}

function g3Area() {
    const a = randInt(11, 99);
    const b = randInt(2, 9);
    return intQuestion(`${a} × ${b} =`, a * b);
}

function g3Days() {
    const year = randInt(1990, 2035);
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return intQuestion(`${year}年2月有（）天`, leap ? 29 : 28);
}

// 三年级上册：万以内加减法（二）、倍的认识、多位数乘一位数、长方形和正方形、分数初步、时分秒
const SEMESTER_3_1 = [
    [5, g3AddSub],
    [5, g3Mul1],
    [2, g3Perimeter],
    [3, g3FractionSame],
    [2, g3TimeCalc],
    [2, g3Double],
];

// 三年级下册：除数是一位数的除法、两位数乘两位数、面积、小数初步、年月日
const SEMESTER_3_2 = [
    [5, g3Div1],
    [3, g3DivRemainder],
    [5, g3Mul2],
    [2, g3Area],
    [3, g3Decimal1],
    [2, g3Days],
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

function g4Unit() {
    const kind = randInt(1, 3);
    if (kind === 1) {
        const a = randInt(1, 9);
        return intQuestion(`${a}公顷 = （）平方米`, a * 10000);
    }
    if (kind === 2) {
        const a = randInt(1, 9);
        return intQuestion(`${a}平方千米 = （）公顷`, a * 100);
    }
    const a = randInt(1, 9);
    return intQuestion(`${a}万 = （）`, a * 10000);
}

function g4Triangle() {
    const a = randInt(20, 100);
    const b = randInt(20, 150 - a);
    return intQuestion(`180 - ${a} - ${b} =`, 180 - a - b);
}

function g4Average() {
    const avg = randInt(20, 99);
    const d1 = randInt(-8, 8);
    const d2 = randInt(-8, 8);
    const a = avg + d1;
    const b = avg + d2;
    const c = avg - d1 - d2;
    return intQuestion(`(${a} + ${b} + ${c}) ÷ 3 =`, avg);
}

// 四年级上册：大数的认识、三位数乘两位数、除数是两位数的除法、公顷和平方千米
const SEMESTER_4_1 = [
    [5, g4Mul3x2],
    [5, g4Div2],
    [3, g4Big],
    [2, g4Unit],
];

// 四年级下册：四则运算、运算定律、小数的加减法、三角形、平均数
const SEMESTER_4_2 = [
    [5, g4Mixed],
    [4, g4Simple],
    [4, g4Decimal],
    [2, g4Triangle],
    [2, g4Average],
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

function g5Area() {
    const kind = randInt(1, 3);
    if (kind === 1) {
        const a = randInt(2, 20);
        const b = randInt(2, 20);
        return intQuestion(`${a} × ${b} =`, a * b);
    }
    if (kind === 2) {
        const a = randInt(2, 20);
        const b = randInt(1, 10) * 2;
        return intQuestion(`${a} × ${b} ÷ 2 =`, (a * b) / 2);
    }
    const a = randInt(2, 15);
    const b = randInt(2, 15);
    const h = randInt(1, 6) * 2;
    return intQuestion(`(${a} + ${b}) × ${h} ÷ 2 =`, ((a + b) * h) / 2);
}

function g5Factor() {
    let x = randInt(2, 9);
    let y = randInt(2, 9);
    while (gcd(x, y) !== 1) y = randInt(2, 9);
    const g = randInt(2, 12);
    const a = g * x;
    const b = g * y;
    if (Math.random() < 0.5) {
        return intQuestion(`${a} 和 ${b} 的最大公因数 =`, g);
    }
    return intQuestion(`${a} 和 ${b} 的最小公倍数 =`, g * x * y);
}

function g5Volume() {
    const kind = randInt(1, 3);
    const a = randInt(2, 12);
    const b = randInt(2, 12);
    const c = randInt(2, 12);
    if (kind === 1) {
        return intQuestion(`${a} × ${b} × ${c} =`, a * b * c);
    }
    if (kind === 2) {
        return intQuestion(`(${a} × ${b} + ${a} × ${c} + ${b} × ${c}) × 2 =`, (a * b + a * c + b * c) * 2);
    }
    return intQuestion(`${a} × ${a} × ${a} =`, a * a * a);
}

// 五年级上册：小数乘除法、简易方程、多边形的面积
const SEMESTER_5_1 = [
    [5, g5DecimalMul],
    [5, g5DecimalDiv],
    [4, g5Equation],
    [2, g5EquationDecimal],
    [4, g5Mixed],
    [3, g5Area],
];

// 五年级下册：因数与倍数、分数的加法和减法、长方体和正方体
const SEMESTER_5_2 = [
    [6, g5FractionAdd],
    [6, g5FractionSub],
    [3, g5Factor],
    [4, g5Volume],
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

function g6Cylinder() {
    const r = randInt(1, 10);
    const h = randInt(2, 10);
    if (Math.random() < 0.5) {
        return decimalQuestion(`3.14 × ${r} × ${r} × ${h} =`, 3.14 * r * r * h);
    }
    return decimalQuestion(`2 × 3.14 × ${r} × ${h} =`, 2 * 3.14 * r * h);
}

function g6Cone() {
    const r = randInt(1, 10);
    // 让高是 3 的倍数，圆锥体积除以 3 后是有限小数
    const h = pickOne([3, 6, 9]);
    return decimalQuestion(`3.14 × ${r} × ${r} × ${h} ÷ 3 =`, (3.14 * r * r * h) / 3);
}

// 六年级上册：分数乘除法、比、圆、百分数（一）
const SEMESTER_6_1 = [
    [5, g6FractionMul],
    [5, g6FractionDiv],
    [4, g6FractionMixed],
    [4, g6PercentOf],
    [2, g6PercentRate],
    [3, g6Ratio],
    [3, g6Circle],
];

// 六年级下册：负数、百分数（二）、圆柱与圆锥、比例
const SEMESTER_6_2 = [
    [4, g6Negative],
    [4, g6PercentOf],
    [3, g6PercentRate],
    [3, g6Ratio],
    [3, g6Cylinder],
    [3, g6Cone],
];

// 人教版一至六年级上下册，共 12 个学期
const SEMESTER_GENERATORS = {
    '1-1': SEMESTER_1_1,
    '1-2': SEMESTER_1_2,
    '2-1': SEMESTER_2_1,
    '2-2': SEMESTER_2_2,
    '3-1': SEMESTER_3_1,
    '3-2': SEMESTER_3_2,
    '4-1': SEMESTER_4_1,
    '4-2': SEMESTER_4_2,
    '5-1': SEMESTER_5_1,
    '5-2': SEMESTER_5_2,
    '6-1': SEMESTER_6_1,
    '6-2': SEMESTER_6_2,
};

const SEMESTER_LABELS = {
    1: { 1: '一年级上', 2: '一年级下' },
    2: { 1: '二年级上', 2: '二年级下' },
    3: { 1: '三年级上', 2: '三年级下' },
    4: { 1: '四年级上', 2: '四年级下' },
    5: { 1: '五年级上', 2: '五年级下' },
    6: { 1: '六年级上', 2: '六年级下' },
};

function semesterLabel(grade, term) {
    return SEMESTER_LABELS[grade]?.[term] || `${grade} 年级`;
}

function weightedQuestion(grade, term) {
    const list =
        SEMESTER_GENERATORS[`${grade}-${term}`] ||
        SEMESTER_GENERATORS[`${grade}-1`] ||
        SEMESTER_GENERATORS['3-1'];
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
export function generateQuestions(grade, count, term = 1) {
    const target = Math.max(1, Math.round(Number(count) || 0));
    const questions = [];
    const seen = new Set();
    const attempts = target * 60;
    for (let i = 0; i < attempts && questions.length < target; i += 1) {
        const question = weightedQuestion(grade, term);
        if (!question) continue;
        if (seen.has(question.expression)) continue;
        seen.add(question.expression);
        questions.push(question);
    }
    // 极端情况下题目池不够大，允许少量重复，保证任务能开始
    while (questions.length < target) {
        const question = weightedQuestion(grade, term);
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

function mathRule(settings = {}) {
    const minCount = clamp(settings.mathMinCount ?? 20, 1, 100);
    const maxCount = clamp(settings.mathMaxCount ?? Math.max(minCount + 1, minCount * 3), minCount + 1, 300);
    const streakRequired = clamp(settings.mathStreakCount ?? Math.min(20, minCount), 1, maxCount);
    return {
        minCount,
        targetCount: minCount,
        maxCount,
        streakRequired,
    };
}

function sessionFromRow(row) {
    if (!row) return null;
    const term = row.term === 2 ? 2 : 1;
    return {
        id: row.id,
        date: row.date,
        grade: row.grade,
        term,
        semesterLabel: semesterLabel(row.grade, term),
        isExtra: !!row.is_extra,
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

function findLatestMainSession(date) {
    return db
        .prepare('SELECT * FROM math_sessions WHERE date = ? AND is_extra = 0 ORDER BY started_at DESC LIMIT 1')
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
        remainingCount: Math.max(0, session.targetCount - session.answeredCount),
        remainingStreak: Math.max(0, session.streakRequired - session.currentStreak),
        finished: session.status !== 'active',
        // 当天第一次完成任务（含做满上限）后才有积分；额外加练不计积分
        points:
            !session.isExtra && (session.status === 'completed' || session.status === 'capped')
                ? getSubjectPoints('math', session.date)
                : null,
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

function createSession(grade, term, rule, isExtra = false) {
    const questions = generateQuestions(grade, rule.maxCount, term);
    if (questions.length < rule.maxCount) {
        throw new Error('题目生成失败，请稍后重试');
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
        db.prepare(
            `INSERT INTO math_sessions
             (id, date, grade, term, is_extra, status, target_count, streak_required, max_count,
              answered_count, correct_count, wrong_count, current_streak, best_streak, started_at)
             VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, 0, 0, 0, 0, 0, ?)`,
        ).run(
            id,
            todayStr(),
            grade,
            term,
            isExtra ? 1 : 0,
            rule.targetCount,
            rule.streakRequired,
            rule.maxCount,
            now,
        );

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
        const term = clamp(settings.mathTerm ?? 1, 1, 2);
        const today = todayStr();
        const active = findActiveSession(today);
        const latest = active || findLatestSession(today);
        const rule = mathRule(settings);
        res.json({
            config: {
                grade,
                term,
                semesterLabel: semesterLabel(grade, term),
                minCount: rule.minCount,
                // 兼容旧前端字段名
                dailyCount: rule.minCount,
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
        const term = clamp(body.term ?? settings.mathTerm ?? 1, 1, 2);
        const restart = body.restart === true;
        const extra = body.extra === true;
        const today = todayStr();
        const active = findActiveSession(today);
        const restartingExtra = !!active?.is_extra;

        if (active) {
            if (active.grade === grade && active.term === term && !restart) {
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

        // 当天任务完成（或做满上限）后，可以再加练一轮；加练不计学习积分
        if (extra || restartingExtra) {
            const main = findLatestMainSession(today);
            if (!main || (main.status !== 'completed' && main.status !== 'capped')) {
                return fail(res, 409, '先完成今天的任务，再来加练一轮');
            }
            const rule = mathRule(settings);
            const row = createSession(grade, term, rule, true);
            return res.json({ session: sessionPayload(row), extra: true });
        }

        const latest = findLatestMainSession(today);
        if (latest && latest.status !== 'abandoned' && !restart) {
            return res.json({ session: sessionPayload(latest), alreadyDone: true });
        }

        const rule = mathRule(settings);
        const row = createSession(grade, term, rule, false);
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
            if (answeredCount >= session.target_count && currentStreak >= session.streak_required) {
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
            // 完成当天任务或做满上限都发积分；额外加练不计积分
            if (!session.is_extra && (status === 'completed' || status === 'capped')) {
                refreshDailyPoints(session.date, 'math');
            }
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
                `SELECT i.*, s.date AS session_date, s.grade AS session_grade, s.term AS session_term,
                        s.is_extra AS session_is_extra, s.status AS session_status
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
                    term: row.session_term === 2 ? 2 : 1,
                    semesterLabel: semesterLabel(row.session_grade, row.session_term),
                    isExtra: !!row.session_is_extra,
                    sessionStatus: row.session_status,
                };
            }),
        });
    }),
);

