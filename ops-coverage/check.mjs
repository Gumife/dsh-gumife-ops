import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WS_OPS = import.meta.dirname;
const WS_REPO = join(WS_OPS, '..');
const LIB = join(WS_REPO, 'lib');
const MANIFEST = join(WS_OPS, 'manifest.csv');
const LEDGER = join(WS_REPO, 'docs', 'AUDIT-COVERAGE.md');
const STATUS = new Set(['read', 'partial', 'unread']);

/** Physical line count: a last line with no trailing newline is still a line, and an empty file has none. */
export const countLines = (text) => text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/**
 * The manifest judged against the tree. Everything is a parameter -- the files found, the two
 * documents, and the way a file's lines are counted -- so each rule can be driven red by a test
 * instead of only when the real repository happens to drift (2026-12-28).
 * @returns {{ failures: string[], rows: Map<string, object>, unnamed: string[] }}
 */
export function manifestFailures({ actual, manifestText, ledgerText, linesOf }) {
    const failures = [];
    const lines = manifestText.trim().split('\n');
    if (lines[0] !== 'path,lines,status,basis') failures.push('header must be path,lines,status,basis');
    const rows = new Map();
    for (const line of lines.slice(1)) {
        const parts = line.split(',');
        if (parts.length < 4) { failures.push('short row: ' + line); continue; }
        const [path, count, status, ...rest] = parts;
        const basis = rest.join(',');
        if (rows.has(path)) failures.push('duplicate row: ' + path);
        if (!STATUS.has(status)) failures.push('unknown status ' + status + ' for ' + path);
        if (status === 'partial' && !/\d/.test(basis)) failures.push('partial row without a range: ' + path);
        if (status === 'unread' && basis.trim() === '') failures.push('unread row without a reason: ' + path);
        rows.set(path, { count: Number(count), status, basis });
    }
    for (const path of actual) {
        if (!rows.has(path)) { failures.push('missing from manifest: ' + path); continue; }
        // The count is what the totals and the audited share are computed from, so it is checked against the file, not trusted.
        const disk = linesOf(path);
        if (rows.get(path).count !== disk) failures.push(path + ': manifest says ' + rows.get(path).count + ' lines, file has ' + disk);
    }
    for (const path of rows.keys()) if (!actual.includes(path)) failures.push('stale manifest row: ' + path);
    const unnamed = [...rows]
        .filter(([path, row]) => row.status !== 'unread' && !ledgerText.includes(path) && !ledgerText.includes(path.split('/').pop().replace(/\.js$/u, '')))
        .map(([path]) => path);
    return { failures, rows, unnamed };
}

/** Files, physical lines and the audited share, from the rows the manifest declared. */
export function totalsOf(rows) {
    const tally = { read: 0, partial: 0, unread: 0 };
    const byStatusLines = { read: 0, partial: 0, unread: 0 };
    let total = 0;
    for (const row of rows.values()) {
        tally[row.status] += 1;
        byStatusLines[row.status] += row.count;
        total += row.count;
    }
    return { tally, byStatusLines, total };
}

const walk = (directory, out = []) => {
    for (const name of readdirSync(directory)) {
        const file = join(directory, name);
        if (statSync(file).isDirectory()) walk(file, out);
        else if (name.endsWith('.js')) out.push(file.slice(LIB.length + 1).replaceAll('\\', '/'));
    }
    return out;
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
    const actual = walk(LIB).sort();
    const { failures, rows, unnamed } = manifestFailures({
        actual,
        manifestText: readFileSync(MANIFEST, 'utf8'),
        ledgerText: readFileSync(LEDGER, 'utf8'),
        linesOf: (path) => countLines(readFileSync(join(LIB, path), 'utf8')),
    });
    const { tally, byStatusLines, total } = totalsOf(rows);
    console.log('files', rows.size, 'lines', total);
    for (const status of ['read', 'partial', 'unread'])
        console.log('  ' + status.padEnd(7), String(tally[status]).padStart(3), 'files', String(byStatusLines[status]).padStart(6), 'lines');
    console.log('audited share', ((byStatusLines.read + byStatusLines.partial) / total * 100).toFixed(1) + '%');
    console.log('claimed but not named in the ledger:', unnamed.length);
    // A mention in the ledger is not a read. Print the range record beside it so the weaker
    // number can never be quoted as coverage on its own (see the 235-round correction there).
    try {
        const ranges = readFileSync(join(WS_OPS, 'js-ranges.csv'), 'utf8').trim().split('\n').slice(1);
        const full = ranges.filter((row) => /,read,/u.test(row)).length;
        console.log('range record:', full + ' read / ' + ranges.length + ' listed, of ' + rows.size + ' files');
    }
    catch { console.log('range record: none'); }
    if (failures.length === 0 && unnamed.length === 0) console.log('PASS');
    else {
        console.log('FAIL');
        for (const failure of [...failures, ...unnamed.map((path) => 'claimed but not named in the ledger: ' + path)].slice(0, 20)) console.log('  ' + failure);
        process.exitCode = 1;
    }
}
