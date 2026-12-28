// `ops-coverage/fix-ledgers.mjs` corrects numbers only: the `lines` column and the total written
// inside a basis. It used to read and rewrite the real ledgers at import time, so no rule in it
// could be driven red. `columns` and `fixRow` are that arithmetic as functions of (row, real).
import assert from 'node:assert/strict';
import test from 'node:test';
import { columns, fixRow } from '../../ops-coverage/fix-ledgers.mjs';

test('a well-formed row splits into four columns', () => {
    assert.deepEqual(columns('lib/a.js,12,read,read all 12 lines the decision'), {
        path: 'lib/a.js', count: '12', status: 'read', basis: 'read all 12 lines the decision',
    });
});

// The basis is prose and may contain commas; splitting on every comma would shift the columns and
// make the count look like part of the path.
test('a comma inside the basis does not shift the columns', () => {
    const row = columns('lib/a.js,7,read,read all 7 lines this, and that, and more');
    assert.equal(row.path, 'lib/a.js');
    assert.equal(row.count, '7');
    assert.equal(row.basis, 'read all 7 lines this, and that, and more');
});

test('a row with too few columns is not a row', () => {
    assert.equal(columns('lib/a.js,12'), null);
    assert.equal(columns(''), null);
});

test('a row whose count already matches is left untouched', () => {
    const line = 'lib/a.js,12,read,read all 12 lines the decision';
    const fixed = fixRow(line, 12);
    assert.equal(fixed.changed, false);
    assert.equal(fixed.next, line);
    assert.equal(fixed.overflow, null);
});

test('a stale count is corrected in place, and the basis is not touched here', () => {
    const fixed = fixRow('lib/a.js,9,unread,no access yet', 12);
    assert.equal(fixed.changed, true);
    assert.equal(fixed.next, 'lib/a.js,12,unread,no access yet', 'only the count column moves');
});

test('a read basis that states a total has that total corrected too', () => {
    const fixed = fixRow('lib/a.js,9,read,read all 9 lines the decision', 12);
    assert.equal(fixed.next, 'lib/a.js,12,read,read all 12 lines the decision');
});

test('a partial basis that states a total has it corrected, and the ranges are left alone', () => {
    const fixed = fixRow('lib/a.js,20,partial,1-4 of 20 lines', 12);
    assert.equal(fixed.next, 'lib/a.js,12,partial,1-4 of 12 lines');
    assert.equal(fixed.overflow, null, '1-4 still fits, so nothing is reported');
});

// A range past the end of the file is reported, never trimmed: choosing which lines were read is
// not an arithmetic fix, and shrinking a range could hide an unread file.
test('ranges that reach past the file are reported and left as written', () => {
    const fixed = fixRow('lib/a.js,20,partial,1-9 of 20 lines', 12);
    assert.equal(fixed.overflow, null, '1-9 still fits inside 12 lines, so nothing is reported');
    const over = fixRow('lib/a.js,20,partial,1-40 of 20 lines', 12);
    assert.deepEqual(over.overflow, { highest: 40, real: 12 });
    assert.equal(over.next.includes('1-40'), true, 'the range stays exactly as written');
});

test('a malformed row passes through unchanged with no overflow', () => {
    const fixed = fixRow('not,a,row', 12);
    assert.equal(fixed.row, null);
    assert.equal(fixed.changed, false);
    assert.equal(fixed.overflow, null);
    assert.equal(fixed.next, 'not,a,row');
});

test('a basis naming no total is not invented, only the count moves', () => {
    const fixed = fixRow('lib/a.js,9,read,looked at the decision code', 12);
    assert.equal(fixed.next, 'lib/a.js,12,read,looked at the decision code');
});
