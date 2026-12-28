import { readFileSync, readdirSync, statSync } from 'node:fs';
import path, { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WS_OPS = import.meta.dirname;
const WS_REPO = resolve(WS_OPS, '..');
const ROOT = join(WS_REPO, 'native');
const MANIFEST = join(WS_OPS, 'manifest-rust.csv');
const LEDGER = join(WS_REPO, 'docs', 'AUDIT-COVERAGE.md');
const STATUS = new Set(['read', 'partial', 'unread']);

/** Physical line count: a last line with no trailing newline is still a line, and an empty file has none. */
export const countLines = (text) => text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/**
 * The Rust manifest judged against the tree. Rust needs a tighter naming rule than JS: `mod.rs`,
 * `lib.rs` and `main.rs` repeat across crates, so a bare basename proves nothing unless it is the
 * only file carrying that name (2026-12-28: every parameter, so each rule can be driven red).
 * @returns {{ failures: string[], rows: Map<string, object>, unnamed: string[] }}
 */
export function rustManifestFailures({ actual, manifestText, ledgerText, linesOf }) {
    const failures = [];
    const lines = manifestText.trim().split('\n');
    if (lines[0] !== 'path,lines,status,basis') failures.push('header must be path,lines,status,basis');
    const rows = new Map();
    for (const line of lines.slice(1)) {
        const [file, count, status, ...rest] = line.split(',');
        if (!STATUS.has(status)) failures.push('unknown status ' + status + ' for ' + file);
        if (status === 'partial' && !/\d/.test(rest.join(','))) failures.push('partial without range: ' + file);
        rows.set(file, { count: Number(count), status, basis: rest.join(',') });
    }
    for (const file of actual) if (!rows.has(file)) failures.push('missing: ' + file);
    for (const file of rows.keys()) if (!actual.includes(file)) failures.push('stale: ' + file);
    // Same assertion as the JS manifest: a file recorded as read or partial has to be named in the
    // ledger, or the status is a claim with no evidence behind it.
    const baseCount = new Map();
    for (const file of actual) {
        const base = file.split('/').pop();
        baseCount.set(base, (baseCount.get(base) ?? 0) + 1);
    }
    const named = (file) => {
        if (ledgerText.includes(file)) return true;
        const tail = file.slice(file.indexOf('/src/') + 1);
        if (ledgerText.includes(tail)) return true;
        const base = file.split('/').pop();
        return baseCount.get(base) === 1 && ledgerText.includes(base);
    };
    const unnamed = [...rows].filter(([file, row]) => row.status !== 'unread' && !named(file)).map(([file]) => file);
    // A printed count is not a guard. This used to be informational only, which is exactly how 33 of
    // 35 recorded reads drifted out of the ledger unnoticed.
    if (unnamed.length) failures.push('claimed but not named in the ledger: ' + unnamed.length + ' (' + unnamed.slice(0, 3).join(', ') + ')');
    // Every recorded read states how much it covered. When it names a total, that total has to be the
    // file's real length -- that is the one part of a read claim this script can actually falsify.
    for (const [file, row] of rows) {
        if (row.status === 'unread') continue;
        const of = /of (\d+)/.exec(row.basis);
        const all = /read all (\d+)/.exec(row.basis);
        const claimed = of ? Number(of[1]) : (all ? Number(all[1]) : null);
        if (claimed === null) failures.push('basis states no line total: ' + file);
        else if (claimed !== row.count) failures.push('basis says ' + claimed + ' lines, file has ' + row.count + ': ' + file);
        if (all && Number(all[1]) > row.count) failures.push('claims more lines than the file has: ' + file);
    }
    // The count column itself has to match the file. Until this existed the basis and the count
    // could agree with one another while both described a file that no longer had that many lines.
    for (const [file, row] of rows) {
        if (row.status === 'unread') continue;
        const disk = linesOf(file);
        if (disk !== row.count) failures.push(file + ': ledger says ' + row.count + ' lines, file has ' + disk);
    }
    return { failures, rows, unnamed };
}

/** Files and physical lines, from the rows the manifest declared. */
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
        if (name === 'target') continue;
        const file = join(directory, name);
        if (statSync(file).isDirectory()) walk(file, out);
        else if (name.endsWith('.rs')) out.push(file.slice(ROOT.length + 1).replaceAll('\\', '/'));
    }
    return out;
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
    const actual = walk(ROOT).sort();
    const { failures, rows, unnamed } = rustManifestFailures({
        actual,
        manifestText: readFileSync(MANIFEST, 'utf8'),
        ledgerText: readFileSync(LEDGER, 'utf8'),
        linesOf: (file) => countLines(readFileSync(join(ROOT, file), 'utf8')),
    });
    const { tally, byStatusLines, total } = totalsOf(rows);
    console.log('files', rows.size, 'lines', total);
    for (const status of ['read', 'partial', 'unread'])
        console.log('  ' + status.padEnd(7), String(tally[status]).padStart(3), 'files', String(byStatusLines[status]).padStart(6), 'lines');
    console.log('audited share', ((byStatusLines.read + byStatusLines.partial) / total * 100).toFixed(1) + '%');
    console.log('claimed but not named in the ledger:', unnamed.length);
    if (failures.length === 0) console.log('PASS');
    else {
        console.log('FAIL');
        for (const failure of failures.slice(0, 20)) console.log('  ' + failure);
        process.exitCode = 1;
    }
}
