/**
 * Keep `docs/coverage/` in step with the ledgers it copies, and drop rows that can no longer be true.
 *
 * The directory is the rollback copy of the ledgers, so it may be older than them -- but it must
 * not name files that no longer exist: after the delivery gate was removed it still listed eight
 * deleted files, and only a hand-written grep found it (2026-12-30). `coverage-snapshot.test.mjs`
 * checks the result; this script produces it.
 *
 * Usage: node ops-coverage/sync-snapshots.mjs [--check]
 *   --check  report what would change and exit 1 instead of writing.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CHECK = process.argv.includes('--check');
/** The snapshots that mirror a ledger one for one. */
const COPIES = ['js-ranges.csv', 'manifest-aux.csv', 'manifest-rust.csv'];
/** The audit ledger carries lib paths without the prefix, so its rows resolve under lib/. */
const AUDIT_LEDGER = 'docs/AUDIT-COVERAGE-LEDGER.csv';

let changed = 0;
for (const name of COPIES) {
    const from = path.join(ROOT, 'ops-coverage', name);
    const to = path.join(ROOT, 'docs', 'coverage', name);
    if (!existsSync(from)) {
        console.error('missing ledger: ' + name);
        process.exitCode = 1;
        continue;
    }
    const stale = !existsSync(to) || !readFileSync(from).equals(readFileSync(to));
    if (!stale) continue;
    changed += 1;
    if (CHECK) {
        console.error(name + ': the snapshot differs from the ledger');
        process.exitCode = 1;
        continue;
    }
    copyFileSync(from, to);
    console.log('refreshed ' + name);
}

const ledger = path.join(ROOT, AUDIT_LEDGER);
if (existsSync(ledger)) {
    const rows = readFileSync(ledger, 'utf8').split(String.fromCharCode(10));
    const kept = [];
    const dead = [];
    for (const line of rows) {
        if (line.trim() === '') continue;
        const file = line.split(',')[0];
        if (file === 'path') { kept.push(line); continue; }
        if (!existsSync(path.join(ROOT, 'lib', file))) { dead.push(file); continue; }
        kept.push(line);
    }
    if (dead.length > 0) {
        changed += 1;
        if (CHECK) {
            console.error(AUDIT_LEDGER + ': ' + dead.length + ' row(s) name files that no longer exist (' + dead.slice(0, 3).join(', ') + ')');
            process.exitCode = 1;
        }
        else {
            writeFileSync(ledger, kept.join(String.fromCharCode(10)) + String.fromCharCode(10));
            console.log(AUDIT_LEDGER + ': dropped ' + dead.length + ' dead row(s)');
        }
    }
}

if (CHECK && changed === 0) console.log('snapshots are in step');
