import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');
const REPO = `${WS_REPO}`;
const MANIFEST = `${WS_OPS}/manifest-aux.csv`;
const LEDGER = `${WS_REPO}/docs/AUDIT-COVERAGE.md`;
const HEADER = 'path,lines,status,basis';
const STATUS = new Set(['read', 'partial', 'unread']);

/** Which tracked files belong in this ledger at all. */
export function picked(file) {
    return (file.startsWith('test/') && /\.(mjs|py|sh)$/u.test(file))
        || (file.startsWith('bin/') && /\.(mjs|ps1|sh)$/u.test(file))
        || (file.startsWith('scripts/') && /\.(mjs|sh|ps1)$/u.test(file))
        || (file.startsWith('native/') && /\.(cpp|c|h|hpp|cc)$/u.test(file))
        || (file.startsWith('arch/') && /\.mjs$/u.test(file));
}

/**
 * Every rule this gate applies, as a function of its inputs.
 *
 * These rules used to sit at module scope, so importing the file ran them against the real
 * repository and a wrong line count or a dropped duplicate could not be shown to fail. With the
 * inputs as parameters the same rules can be pointed at a manifest that is wrong on purpose --
 * the gate is the thing that decides whether every other ledger can be trusted, so it is the one
 * that most needs to be demonstrable (2026-12-28).
 *
 * @param {{ files: string[], manifestText: string, ledgerText: string,
 *   exists: (file: string) => boolean, readFile: (file: string) => string }} input
 * @returns {{ failures: string[], rows: Map<string, {count: number, status: string, basis: string}>,
 *   actual: string[], unnamed: string[] }}
 */
export function auxFailures({ files, manifestText, ledgerText, exists, readFile }) {
    const failures = [];
    const actual = files.filter(picked);
    const lines = manifestText.trim().split('\n');
    if (lines[0] !== HEADER) failures.push('header must be ' + HEADER);
    const rows = new Map();
    for (const line of lines.slice(1)) {
        const [name, count, status, ...rest] = line.split(',');
        const basis = rest.join(',');
        if (rows.has(name)) failures.push('duplicate row: ' + name);
        if (!STATUS.has(status)) failures.push('unknown status ' + status + ' for ' + name);
        if (!exists(name)) { failures.push('missing file: ' + name); continue; }
        const text = readFile(name);
        // A trailing newline is not an extra line, and a file that ends without one is not
        // shorter than it is. `split('\n').length - 1` gets the second case wrong, which is how
        // 74 rows here agreed with this script while disagreeing with the file.
        const real = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
        if (Number(count) !== real) failures.push(name + ': ledger says ' + count + ' lines, file has ' + real);
        if (status === 'partial') {
            const range = /read (\d+)-(\d+) of (\d+)/u.exec(basis);
            if (!range) failures.push(name + ': partial without a read X-Y of N range');
            else {
                const [from, to, total] = [Number(range[1]), Number(range[2]), Number(range[3])];
                if (from < 1 || to < from || to > real) failures.push(name + ': range ' + range[0] + ' outside 1-' + real);
                if (total !== real) failures.push(name + ': range names total ' + total + ', file has ' + real);
            }
        }
        else if (status === 'read') {
            if (!/read all \d+ lines|all \d+ lines/u.test(basis)) failures.push(name + ': read row must state how many lines were read');
        }
        rows.set(name, { count: Number(count), status, basis });
    }
    for (const file of actual) if (!rows.has(file)) failures.push('missing from manifest: ' + file);
    for (const file of rows.keys()) if (!actual.includes(file)) failures.push('stale manifest row: ' + file);
    const baseCount = new Map();
    for (const file of actual) { const base = file.split('/').pop(); baseCount.set(base, (baseCount.get(base) ?? 0) + 1); }
    const named = (file) => {
        if (ledgerText.includes(file)) return true;
        const base = file.split('/').pop();
        return baseCount.get(base) === 1 && ledgerText.includes(base);
    };
    const unnamed = [...rows].filter(([file, row]) => row.status !== 'unread' && !named(file)).map(([file]) => file);
    if (unnamed.length) failures.push('claimed but not named in the ledger: ' + unnamed.length + ' (' + unnamed.slice(0, 5).join(', ') + ')');
    return { failures, rows, actual, unnamed };
}

function main() {
    const files = execFileSync('git', ['-C', REPO, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean).sort();
    const { failures, rows, unnamed } = auxFailures({
        files,
        manifestText: readFileSync(MANIFEST, 'utf8'),
        ledgerText: readFileSync(LEDGER, 'utf8'),
        exists: (file) => existsSync(REPO + '/' + file),
        readFile: (file) => readFileSync(REPO + '/' + file, 'utf8'),
    });
    const tally = { read: 0, partial: 0, unread: 0 };
    const byLines = { read: 0, partial: 0, unread: 0 };
    let total = 0;
    for (const row of rows.values()) { tally[row.status] += 1; byLines[row.status] += row.count; total += row.count; }
    console.log('files', rows.size, 'lines', total);
    for (const status of ['read', 'partial', 'unread']) console.log('  ' + status.padEnd(7), String(tally[status]).padStart(3), 'files', String(byLines[status]).padStart(6), 'lines');
    console.log('read share', (total === 0 ? 0 : byLines.read / total * 100).toFixed(1) + '%');
    console.log('claimed but not named in the ledger:', unnamed.length);
    if (failures.length) {
        console.log('FAIL');
        for (const failure of failures.slice(0, 20)) console.log('  ' + failure);
        process.exitCode = 1;
    }
    else console.log('PASS');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)))
    main();
