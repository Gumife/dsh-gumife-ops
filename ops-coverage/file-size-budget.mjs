/**
 * How long each already-large file may stay.
 *
 * Upstream keeps its compatibility layer from growing by writing the rule in the file header and
 * trusting readers (2026-12-27, `src/adapter/dsh/ptc-sdk.ts`). A comment cannot fail, so here the
 * same rule is a number: a file at or above THRESHOLD is recorded at its current length and may
 * only get shorter. The point is not tidiness -- it is that a 900-line module full of decisions is
 * where one more branch nobody re-reads goes unnoticed.
 *
 * Two files are excluded because growing is their design: the mutation table (one entry per
 * mutation) and the generated client bundle (rebuilt from `lib/client/`).
 *
 * Usage: node ops-coverage/file-size-budget.mjs [--write]
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUDGET_PATH = 'ops-coverage/file-size-budget.json';
export const THRESHOLD = 300;
/** Files whose length is a product of the design, not a decision to keep adding branches. */
export const EXEMPT = Object.freeze(['scripts/mutate-gates.mjs', 'lib/client.js']);

/** Physical line count, the same arithmetic the other ledgers use. */
export const countLines = (text) => text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/** Every .js/.mjs file under the roots, as `file -> lines`. */
export function measure(roots = ['lib', 'scripts', 'bin'], read = (file) => readFileSync(file, 'utf8'), list = readdirSync) {
    const out = new Map();
    const walk = (dir) => {
        for (const entry of list(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) { if (entry.name === 'target' || entry.name === 'node_modules') continue; walk(full); }
            else if (/\.(mjs|js)$/u.test(entry.name)) out.set(full.replace(/\\/gu, '/'), countLines(read(full)));
        }
    };
    for (const dir of roots) walk(dir);
    return out;
}

/**
 * What the budget says about one file, given what it currently measures.
 * @returns {{ status: 'ok'|'over'|'gone'|'unrecorded', message?: string, lines?: number, cap?: number }}
 */
export function verdict(file, measured, budget) {
    const cap = budget[file];
    if (cap === undefined) return { status: 'unrecorded', lines: measured };
    if (measured === undefined) return { status: 'gone', cap, message: file + ' is recorded at ' + cap + ' lines but no longer exists' };
    if (measured > cap) return { status: 'over', lines: measured, cap, message: file + ': ' + measured + ' lines, budget is ' + cap + ' (split it or record why it must grow)' };
    return { status: 'ok', lines: measured, cap };
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
    const measured = measure();
    const write = process.argv.includes('--write');
    const budget = write ? {} : JSON.parse(readFileSync(BUDGET_PATH, 'utf8'));
    if (write) {
        for (const [file, lines] of measured) if (lines >= THRESHOLD && !EXEMPT.includes(file)) budget[file] = lines;
        writeFileSync(BUDGET_PATH, JSON.stringify(budget, null, 2) + '\n');
        console.log('recorded ' + Object.keys(budget).length + ' files at or above ' + THRESHOLD + ' lines');
    }
    else {
        const problems = [];
        for (const file of Object.keys(budget)) {
            const answer = verdict(file, measured.get(file), budget);
            if (answer.status !== 'ok') problems.push(answer.message);
        }
        for (const [file, lines] of measured) {
            if (lines >= THRESHOLD && budget[file] === undefined && !EXEMPT.includes(file))
                problems.push(file + ' is ' + lines + ' lines and has no budget: record it with --write or split it');
        }
        for (const problem of problems) console.log('  ' + problem);
        console.log(problems.length === 0 ? 'PASS (' + Object.keys(budget).length + ' files inside budget)' : 'FAIL');
        process.exitCode = problems.length === 0 ? 0 : 1;
    }
}
