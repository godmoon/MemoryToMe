import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 生成检查不需要碰真实数据，每次都在临时目录里建一个空库
const dataDir = path.join(os.tmpdir(), 'memorytome-check-math');
fs.rmSync(dataDir, { recursive: true, force: true });
process.env.DATA_DIR = dataDir;

const { answerText, checkAnswer, generateQuestions } = await import('../server/math.js');

const GRADES = [1, 2, 3, 4, 5, 6];
const TERMS = [1, 2];
const SAMPLE = 100;
let failed = 0;

function label(grade, term) {
    return `${grade} 年级${term === 2 ? '下' : '上'}`;
}

function fail(grade, term, question, message) {
    failed += 1;
    console.error(`[${label(grade, term)}] ${message}: ${question.expression} => ${answerText(question.answer)}`);
}

function selfAnswer(answer) {
    if (answer.kind === 'fraction') return { num: answer.num, den: answer.den };
    if (answer.kind === 'remainder') return { quotient: answer.quotient, remainder: answer.remainder };
    return { value: answer.value };
}

for (const grade of GRADES) {
    for (const term of TERMS) {
        const questions = generateQuestions(grade, SAMPLE, term);
        const seen = new Set();
        let duplicates = 0;
        let negative = 0;

        for (const question of questions) {
            if (!question.expression || !question.answer) {
                fail(grade, term, question, '题目或答案为空');
                continue;
            }
            if (seen.has(question.expression)) duplicates += 1;
            seen.add(question.expression);

            const answer = question.answer;
            if (answer.kind === 'fraction') {
                if (!Number.isInteger(answer.num) || !Number.isInteger(answer.den) || answer.den <= 0) {
                    fail(grade, term, question, '分数答案不合法');
                }
                if (answer.num < 0) negative += 1;
            } else if (answer.kind === 'remainder') {
                if (!Number.isInteger(answer.quotient) || !Number.isInteger(answer.remainder) || answer.remainder < 0) {
                    fail(grade, term, question, '余数答案不合法');
                }
            } else if (!Number.isFinite(Number(answer.value))) {
                fail(grade, term, question, '数字答案不合法');
            } else if (Number(answer.value) < 0 && answer.kind !== 'percent') {
                negative += 1;
            }

            if (grade === 1 && /[×÷]/.test(question.expression)) {
                fail(grade, term, question, '一年级出现了乘除法');
            }

            const checked = checkAnswer(answer, selfAnswer(answer));
            if (!checked.ok || !checked.correct) {
                fail(grade, term, question, '标准答案无法通过判分');
            }
        }

        if (duplicates > 0) {
            console.error(`[${label(grade, term)}] 出现了 ${duplicates} 道重复题`);
            failed += duplicates;
        }

        if (grade !== 6 && negative > 0) {
            console.error(`[${label(grade, term)}] 出现了 ${negative} 道负数结果`);
            failed += negative;
        }

        console.log(`${label(grade, term)}：${questions.length} 道，重复 ${duplicates} 道，负数 ${negative} 道`);
    }
}

if (failed) {
    console.error(`数学出题检查失败：${failed} 个问题`);
    process.exit(1);
}
console.log('数学出题检查通过');
