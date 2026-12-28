// `ops-coverage/check.mjs` decides whether lib/ is covered by the manifest, and it used to read the
// live tree at import time -- so no rule inside it could ever be driven red except by the real
// repository drifting. The rules are now a function of (files, manifest, ledger, line counts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { countLines, manifestFailures, totalsOf } from '../../ops-coverage/check.mjs';

const HEADER = 'path,lines,status,basis';
const run = ({ actual = ['a.js'], rows = 'a.js,3,read,' + 'looked at it', ledger = 'a.js is read', lines = { 'a.js': 3 } } = {}) => manifestFailures({
    actual,
    manifestText: [HEADER, rows].join('\n'),
    ledgerText: ledger,
    linesOf: (path) => lines[path],
});

test('a manifest that agrees with the tree has nothing to report', () => {
    const { failures, unnamed } = run();
    assert.deepEqual(failures, []);
    assert.deepEqual(unnamed, []);
});

test('the header is checked, because a rename would shift every column', () => {
    const { failures } = manifestFailures({ actual: [], manifestText: 'path,count,status,basis', ledgerText: '', linesOf: () => 0 });
    assert.deepEqual(failures, ['header must be path,lines,status,basis']);
});

test('a short row, a duplicate and an unknown status are each named', () => {
    const { failures } = run({ rows: ['a.js,3', 'a.js,3,read,basis', 'a.js,3,read,basis', 'b.js,1,skimmed,basis'].join('\n'), actual: ['a.js', 'b.js'], lines: { 'a.js': 3, 'b.js': 1 } });
    assert.equal(failures.includes('short row: a.js,3'), true, failures.join(' | '));
    assert.equal(failures.includes('duplicate row: a.js'), true, failures.join(' | '));
    assert.equal(failures.includes('unknown status skimmed for b.js'), true, failures.join(' | '));
});

test('a partial row has to carry a range, and an unread row a reason', () => {
    const { failures } = run({ rows: ['a.js,3,partial,no numbers here', 'a.js,3,unread,   '].join('\n') });
    assert.equal(failures.includes('partial row without a range: a.js'), true, failures.join(' | '));
    assert.equal(failures.includes('unread row without a reason: a.js'), true, failures.join(' | '));
});

test('a file on disk that the manifest never names is a failure', () => {
    const { failures } = run({ actual: ['a.js', 'b.js'], lines: { 'a.js': 3 } });
    assert.deepEqual(failures, ['missing from manifest: b.js']);
});

test('a manifest row for a file that is gone is stale, not coverage', () => {
    const { failures } = run({ actual: [], lines: {} });
    assert.equal(failures.includes('stale manifest row: a.js'), true, failures.join(' | '));
});

test('the count is checked against the file rather than trusted', () => {
    const { failures } = run({ lines: { 'a.js': 5 } });
    assert.deepEqual(failures, ['a.js: manifest says 3 lines, file has 5']);
});

// The lookup falls back to the basename, so a one-letter file name would match almost any prose;
// real names are longer, and the fallback is what lets the ledger write `client.js` for
// `client/client.js`. This case uses a name long enough for the fallback to be meaningful.
test('a row the ledger never mentions is reported apart from the failures', () => {
    const { failures, unnamed } = run({ rows: 'alpha.js,3,read,basis', actual: ['alpha.js'], ledger: 'nothing about it', lines: { 'alpha.js': 3 } });
    assert.deepEqual(failures, []);
    assert.deepEqual(unnamed, ['alpha.js'], 'a manifest row with no ledger sentence is the weaker number');
});

test('an unread row is exempt from the ledger sentence, because there is nothing to name', () => {
    const { unnamed } = run({ rows: 'a.js,3,unread,' + 'no access', ledger: 'nothing' });
    assert.deepEqual(unnamed, []);
});

test('the totals are physical lines, so an empty file is zero and a trailing newline is not a line', () => {
    assert.equal(countLines(''), 0);
    assert.equal(countLines('a\n'), 1);
    assert.equal(countLines('a\nb'), 2);
    const { rows } = run({ rows: ['a.js,0,read,basis', 'b.js,4,partial,1-4'].join('\n'), actual: ['a.js', 'b.js'], lines: { 'a.js': 0, 'b.js': 4 } });
    const { tally, byStatusLines, total } = totalsOf(rows);
    assert.deepEqual(tally, { read: 1, partial: 1, unread: 0 });
    assert.equal(total, 4, 'an empty file contributes no lines');
    assert.equal(byStatusLines.read, 0);
});
