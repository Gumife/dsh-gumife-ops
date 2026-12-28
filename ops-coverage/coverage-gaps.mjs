#!/usr/bin/env node
/**
 * Which lines of lib/ never ran while the suite ran?
 *
 * NODE_V8_COVERAGE gives byte ranges per script; this maps them onto line numbers so the
 * answer is a line list, not a heuristic. Usage:
 *   NODE_V8_COVERAGE=<dir> node scripts/test-local.mjs
 *   node ops-coverage/coverage-gaps.mjs <dir>
 *
 * Two warnings learned the hard way:
 *  - "never executed" is not "dead". Lazy import(), browser modules and build-time scripts
 *    all show as zero. Classify before deleting: round 2 of the 0.4 work found 22 such
 *    files and every one of them is loaded by something the static import graph cannot see.
 *  - Only ranges with count > 0 count as executed; a range that exists proves nothing.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIB = join(REPO, 'lib');
export function lineGaps(text, spans) {
    const sorted = [...spans].sort((a, b) => a[0] - b[0]);
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    // An empty file has no lines. Without this the split starts at one and the report counted a
    // line that does not exist -- the other three ledgers already answered 0 (measured 2026-12-28).
    const lineCount = text === '' ? 0 : starts.length - (text.endsWith('\n') ? 1 : 0);
    let cursor = 0;
    let covered = 0;
    const gaps = [];
    for (let line = 0; line < lineCount; line++) {
        const start = starts[line];
        while (cursor < sorted.length && sorted[cursor][1] <= start) cursor++;
        if (cursor < sorted.length && sorted[cursor][0] <= start && sorted[cursor][1] > start) covered++;
        else gaps.push(line + 1);
    }
    return { lineCount, covered, gaps };
}

/** Only a direct run reads a coverage directory; importing this module must not exit. */
const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
const COV = process.argv[2];
if (!COV) { console.error('usage: coverage-gaps.mjs <NODE_V8_COVERAGE dir>'); process.exit(2); }

const ranges = new Map();
for (const name of readdirSync(COV)) {
    if (!name.endsWith('.json')) continue;
    let data;
    try { data = JSON.parse(readFileSync(join(COV, name), 'utf8')); } catch { continue; }
    for (const script of data.result ?? []) {
        const url = script.url ?? '';
        if (!url.startsWith('file:///')) continue;
        const file = decodeURIComponent(url.slice(8)).replace(/\//g, '\\');
        if (!file.toLowerCase().startsWith(LIB.toLowerCase())) continue;
        for (const fn of script.functions ?? []) {
            for (const range of fn.ranges ?? []) {
                if ((range.count ?? 0) <= 0) continue;
                if (!ranges.has(file)) ranges.set(file, []);
                ranges.get(file).push([range.startOffset, range.endOffset]);
            }
        }
    }
}

const walk = (dir, out = []) => {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (name.endsWith('.js')) out.push(full);
    }
    return out;
};

/**
 * Which of `text`'s lines the byte spans actually covered.
 *
 * Only ranges with a positive count reach here: a range that exists proves nothing about whether
 * it ran. A line counts as covered when its first byte falls inside a span, which is why the
 * comparison uses `<= start` on one side and `> start` on the other -- a span that ends exactly at
 * a line start does not cover that line. Pure, so the arithmetic can be tested without a V8 run.
 * @param {string} text file contents
 * @param {Array<[number, number]>} spans byte ranges, in any order
 * @returns {{ lineCount: number, covered: number, gaps: number[] }}
 */
const rows = [];
for (const file of walk(LIB)) {
    const text = readFileSync(file, 'utf8');
    const { lineCount, covered, gaps } = lineGaps(text, ranges.get(file) ?? []);
    rows.push({ file: relative(REPO, file).replace(/\\/g, '/'), lineCount, covered, gaps });
}

const core = rows.filter((row) => !row.file.startsWith('lib/client'));
const sum = (list, key) => list.reduce((total, row) => total + row[key], 0);
const zero = core.filter((row) => row.covered === 0);
console.log('core: ' + core.length + ' files, ' + sum(core, 'lineCount') + ' lines, covered ' + sum(core, 'covered') +
    ' (' + (sum(core, 'covered') / sum(core, 'lineCount') * 100).toFixed(1) + '%)');
console.log('never executed: ' + zero.length + ' files, ' + sum(zero, 'lineCount') + ' lines (not dead by itself)');
for (const row of zero.sort((a, b) => b.lineCount - a.lineCount)) console.log('  ' + String(row.lineCount).padStart(5) + '  ' + row.file);
writeFileSync(join(COV, 'gaps.json'), JSON.stringify(rows, null, 1));
}
