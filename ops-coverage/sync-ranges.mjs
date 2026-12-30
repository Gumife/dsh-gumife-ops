/**
 * Bring `ops-coverage/js-ranges.csv` back in step with the files it describes.
 *
 * `fix-ledgers.mjs` corrects numbers but deliberately refuses to extend a range: a `read` row whose
 * `1-N` no longer covers the file is a claim about what was read, and shrinking or growing it is a
 * judgement. This is that judgement for the one case that is safe -- a row that claims the whole
 * file (`1-N`) and a file that simply changed length. A partial row is left alone, so a real gap
 * still fails `check-js-ranges` instead of being papered over.
 *
 * Usage: node ops-coverage/sync-ranges.mjs [--check]
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LEDGER = path.join(ROOT, 'ops-coverage', 'js-ranges.csv');
const CHECK = process.argv.includes('--check');
const FULL = /^1-(\d+)$/u;
const lineCount = (file) => {
    const text = readFileSync(file, 'utf8');
    const breaks = text.split(String.fromCharCode(10)).length - 1;
    return text.endsWith(String.fromCharCode(10)) ? breaks : breaks + 1;
};

const rows = readFileSync(LEDGER, 'utf8').split(String.fromCharCode(10));
const out = [];
const stale = [];
for (const line of rows) {
    if (line.trim() === '' || line.startsWith('path,')) { out.push(line); continue; }
    const cells = line.split(',');
    const file = path.join(ROOT, cells[0]);
    if (!existsSync(file) || !statSync(file).isFile()) { out.push(line); continue; }
    const measured = lineCount(file);
    const declared = Number(cells[1]);
    const ranges = cells.slice(3).join(',');
    const full = FULL.exec(ranges);
    if (declared === measured && (full === null || Number(full[1]) === measured)) { out.push(line); continue; }
    if (full === null) { out.push(line); continue; }
    stale.push(cells[0] + ': ' + declared + ' -> ' + measured);
    out.push([cells[0], String(measured), cells[2], '1-' + measured].join(','));
}

if (stale.length === 0) {
    console.log('js-ranges is in step');
}
else if (CHECK) {
    console.error('js-ranges is stale: ' + stale.slice(0, 5).join(' | '));
    process.exitCode = 1;
}
else {
    writeFileSync(LEDGER, out.join(String.fromCharCode(10)));
    console.log('rewrote ' + stale.length + ' row(s): ' + stale.slice(0, 5).join(' | '));
}
