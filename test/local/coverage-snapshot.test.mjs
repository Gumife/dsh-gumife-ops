/**
 * The snapshot in docs/coverage is the rollback copy of the ledgers, and nothing compared it with
 * the tree: it was still listing eight files deleted by the delivery-gate removal, and the only way
 * that surfaced was a hand-written grep (2026-12-30).
 *
 * A snapshot may be older than the ledger -- it is a copy, not the authority -- but a row that
 * names a file which no longer exists, or carries a line count the file no longer has, is not a
 * stale copy, it is a wrong one.
 */
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..', '..');
/** The snapshots that mirror a ledger, and where each one's paths are rooted. */
const SNAPSHOTS = [
    { file: 'js-ranges.csv', root: '' },
    { file: 'manifest-aux.csv', root: '' },
    { file: 'manifest-rust.csv', root: 'native/' },
];
const lineCount = (file) => {
    const text = readFileSync(file, 'utf8');
    const breaks = text.split(String.fromCharCode(10)).length - 1;
    return text.endsWith(String.fromCharCode(10)) ? breaks : breaks + 1;
};

for (const { file, root: base } of SNAPSHOTS) {
    test('the ' + file + ' snapshot names only files that exist, with their real length', () => {
        const full = path.join(root, 'docs', 'coverage', file);
        assert.ok(existsSync(full), 'the snapshot is missing: ' + file);
        const rows = readFileSync(full, 'utf8').split(String.fromCharCode(10)).filter((line) => line.trim() !== '');
        assert.ok(rows.length > 1, 'the snapshot has no rows: ' + file);
        const dead = [];
        const wrong = [];
        for (const line of rows.slice(1)) {
            const cells = line.split(',');
            const target = path.join(root, base, cells[0]);
            if (!existsSync(target)) {
                dead.push(cells[0]);
                continue;
            }
            const declared = Number(cells[1]);
            const measured = lineCount(target);
            if (declared !== measured)
                wrong.push(cells[0] + ': says ' + declared + ', file has ' + measured);
        }
        assert.deepEqual(dead, [], 'the snapshot names files that no longer exist: ' + dead.join(', '));
        assert.deepEqual(wrong, [], 'the snapshot carries stale line counts: ' + wrong.join(' | '));
    });
}
