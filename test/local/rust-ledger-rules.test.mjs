// `ops-coverage/check-rust.mjs` decides whether native/ is covered by its manifest. Its rules were
// inline at import time, so none of them had ever been driven red. Two of them are Rust-specific:
// the same basename repeats across crates (so a bare name proves nothing unless it is unique), and
// a read records how many lines it covered (`of N` / `read all N`) which is checked against the
// file rather than trusted.
import assert from 'node:assert/strict';
import test from 'node:test';
import { countLines, rustManifestFailures, totalsOf } from '../../ops-coverage/check-rust.mjs';

const HEADER = 'path,lines,status,basis';

/** @param rows one CSV row; actual defaults to the file that row describes. */
const judge = ({ rows, actual = ['crates/a/src/lib.rs'], ledger = 'crates/a/src/lib.rs is read', lines = { 'crates/a/src/lib.rs': 10 } }) => rustManifestFailures({
    actual,
    manifestText: [HEADER, ...(Array.isArray(rows) ? rows : [rows])].join('\n'),
    ledgerText: ledger,
    linesOf: (file) => lines[file],
});

const OK_ROW = 'crates/a/src/lib.rs,10,read,read all 10 lines what it decides';

test('a manifest that agrees with the tree has nothing to report', () => {
    const { failures, unnamed } = judge({ rows: OK_ROW });
    assert.deepEqual(failures, []);
    assert.deepEqual(unnamed, []);
});

test('the header, an unknown status and a partial row without a range are each named', () => {
    const header = rustManifestFailures({ actual: [], manifestText: 'path,count,status,basis', ledgerText: '', linesOf: () => 0 });
    assert.deepEqual(header.failures, ['header must be path,lines,status,basis']);
    const bad = judge({ rows: 'crates/a/src/lib.rs,10,skimmed,read all 10 lines' });
    assert.equal(bad.failures.includes('unknown status skimmed for crates/a/src/lib.rs'), true, bad.failures.join(' | '));
    const partial = judge({ rows: 'crates/a/src/lib.rs,10,partial,no numbers' });
    assert.equal(partial.failures.includes('partial without range: crates/a/src/lib.rs'), true, partial.failures.join(' | '));
});

test('a file on disk that the manifest never names is missing, and a row for a gone file is stale', () => {
    assert.equal(judge({ rows: OK_ROW, actual: ['crates/a/src/lib.rs', 'crates/b/src/lib.rs'], lines: { 'crates/a/src/lib.rs': 10 } }).failures.includes('missing: crates/b/src/lib.rs'), true);
    assert.equal(judge({ rows: OK_ROW, actual: [], lines: {} }).failures.includes('stale: crates/a/src/lib.rs'), true);
});

test('a full path in the ledger names the file', () => {
    const { unnamed } = judge({ rows: OK_ROW, ledger: 'we read crates/a/src/lib.rs here' });
    assert.deepEqual(unnamed, []);
});

test('the path after src/ also names it, because the ledger usually writes that much', () => {
    const { unnamed } = judge({ rows: OK_ROW, ledger: 'we read src/lib.rs here' });
    assert.deepEqual(unnamed, []);
});

// The Rust-specific rule: mod.rs, lib.rs and main.rs repeat across crates, so the basename alone
// would let one sentence in the ledger cover several files at once.
test('a basename that several files share does not name any of them', () => {
    const two = judge({
        rows: ['crates/a/src/lib.rs,10,read,read all 10 lines x', 'crates/b/src/lib.rs,3,read,read all 3 lines y'],
        actual: ['crates/a/src/lib.rs', 'crates/b/src/lib.rs'],
        ledger: 'lib.rs was read',
        lines: { 'crates/a/src/lib.rs': 10, 'crates/b/src/lib.rs': 3 },
    });
    assert.deepEqual(two.unnamed, ['crates/a/src/lib.rs', 'crates/b/src/lib.rs'], 'an ambiguous basename proves nothing');
    const one = judge({ rows: OK_ROW, ledger: 'lib.rs was read' });
    assert.deepEqual(one.unnamed, [], 'but a unique basename is enough');
});

test('a read whose basis states no line total cannot be checked, so it is refused', () => {
    const { failures } = judge({ rows: 'crates/a/src/lib.rs,10,read,looked at the decision code' });
    assert.equal(failures.includes('basis states no line total: crates/a/src/lib.rs'), true, failures.join(' | '));
});

test('the total in the basis is compared with the manifest count, both ways', () => {
    const short = judge({ rows: 'crates/a/src/lib.rs,10,read,read all 10 of 8 lines' });
    assert.equal(short.failures.includes('basis says 8 lines, file has 10: crates/a/src/lib.rs'), true, short.failures.join(' | '));
    const over = judge({ rows: 'crates/a/src/lib.rs,10,read,read all 20 lines' });
    assert.equal(over.failures.includes('claims more lines than the file has: crates/a/src/lib.rs'), true, over.failures.join(' | '));
});

test('the count column is checked against the file, not only against the basis', () => {
    const { failures } = judge({ rows: OK_ROW, lines: { 'crates/a/src/lib.rs': 7 } });
    assert.equal(failures.includes('crates/a/src/lib.rs: ledger says 10 lines, file has 7'), true, failures.join(' | '));
});

test('an unread row is exempt from the basis and the count checks, because nothing was read', () => {
    const { failures } = judge({ rows: 'crates/a/src/lib.rs,10,unread,no access to this crate', ledger: 'nothing', lines: { 'crates/a/src/lib.rs': 7 } });
    assert.deepEqual(failures, []);
});

test('the totals are physical lines, and an unread row still counts as a file', () => {
    const { rows } = judge({ rows: ['crates/a/src/lib.rs,0,read,read all 0 lines empty', 'crates/b/src/lib.rs,4,unread,not looked at'], actual: ['crates/a/src/lib.rs', 'crates/b/src/lib.rs'], lines: { 'crates/a/src/lib.rs': 0, 'crates/b/src/lib.rs': 4 } });
    const { tally, total } = totalsOf(rows);
    assert.equal(tally.unread, 1);
    assert.equal(total, 4, 'an empty file contributes no lines');
    assert.equal(countLines('a\n'), 1);
});
