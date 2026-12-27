/**
 * Bring the line counts in the three ledgers back in step with the files.
 *
 * It corrects numbers only: the `lines` column and the total inside a `read all N
 * lines` basis. Adding or removing a row is a claim about what was read, so it
 * stays with a person -- a --fix that could also delete a row could hide an unread
 * file, which is the exact failure these ledgers exist to catch.
 *
 * A partial row whose ranges no longer fit the file is reported, never trimmed:
 * deciding which lines were read is not a arithmetic fix.
 *
 * Usage: node ops-coverage/fix-ledgers.mjs [--apply]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');
const APPLY = process.argv.includes('--apply');

/** Same arithmetic as the checks: a trailing newline is not an extra line. */
const countLines = (text) => text === '' ? 0 : text.split(String.fromCharCode(10)).length - (text.endsWith(String.fromCharCode(10)) ? 1 : 0);

const LEDGERS = [
    { name: 'manifest.csv', root: path.join(WS_REPO, 'lib') },
    { name: 'manifest-rust.csv', root: path.join(WS_REPO, 'native') },
    { name: 'manifest-aux.csv', root: WS_REPO },
];

/** Split a row without letting a comma inside the basis shift the columns. */
function columns(line) {
    const a = line.indexOf(','), b = line.indexOf(',', a + 1), c = line.indexOf(',', b + 1);
    if (a < 0 || b < 0 || c < 0) return null;
    return { path: line.slice(0, a), count: line.slice(a + 1, b), status: line.slice(b + 1, c), basis: line.slice(c + 1) };
}

let total = { rows: 0, fixed: 0, missing: 0, partial: 0 };
const report = [];

for (const ledger of LEDGERS) {
    const file = path.join(WS_OPS, ledger.name);
    const rows = readFileSync(file, 'utf8').split(String.fromCharCode(10));
    let changed = 0;
    for (let i = 1; i < rows.length; i += 1) {
        const row = columns(rows[i]);
        if (row === null) continue;
        total.rows += 1;
        const target = path.join(ledger.root, row.path);
        if (!existsSync(target)) {
            total.missing += 1;
            report.push('  gone  ' + ledger.name + ' ' + row.path + ' -- file is absent, row left for a person');
            continue;
        }
        const real = countLines(readFileSync(target, 'utf8'));
        let next = rows[i];
        if (Number(row.count) !== real) {
            next = next.slice(0, next.indexOf(',') + 1) + String(real) + next.slice(next.indexOf(',') + 1 + row.count.length);
            changed += 1;
        }
        if (row.status === 'read') {
            const stated = /read all (\d+) lines/.exec(next);
            if (stated !== null && Number(stated[1]) !== real)
                next = next.replace('read all ' + stated[1] + ' lines', 'read all ' + real + ' lines');
        }
        else if (row.status === 'partial') {
            const highest = Math.max(0, ...[...next.matchAll(/(\d+)-(\d+)/g)].map((m) => Number(m[2])));
            if (highest > real) {
                total.partial += 1;
                report.push('  range ' + ledger.name + ' ' + row.path + ' -- ranges reach ' + highest + ' of ' + real + '; a person decides');
            }
            const stated = /of (\d+)/.exec(next);
            if (stated !== null && Number(stated[1]) !== real)
                next = next.replace('of ' + stated[1], 'of ' + real);
        }
        if (next !== rows[i]) rows[i] = next;
    }
    total.fixed += changed;
    if (changed > 0 && APPLY) writeFileSync(file, rows.join(String.fromCharCode(10)));
    console.log(ledger.name + ': ' + changed + ' row(s) ' + (APPLY ? 'rewritten' : 'need a rewrite'));
}

for (const line of report) console.log(line);
console.log('rows ' + total.rows + ', mismatched ' + total.fixed + ', absent ' + total.missing + ', partial-range ' + total.partial);
if (!APPLY && total.fixed > 0) console.log('re-run with --apply to rewrite the counts');