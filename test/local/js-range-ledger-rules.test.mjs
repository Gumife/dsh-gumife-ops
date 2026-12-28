// `ops-coverage/check-js-ranges.mjs` already took its rules as a pure function of (root, csvText),
// but nothing ever called it with a ledger that was wrong: the three read states and their range
// arithmetic were only ever exercised by the real ledger staying correct.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { HEADER, checkLedger, countLines } from '../../ops-coverage/check-js-ranges.mjs';

/** A tree with one file of `body`, and a ledger row written by the caller. */
function withTree(body, row) {
    const root = mkdtempSync(join(tmpdir(), 'ops-jsr-'));
    writeFileSync(join(root, 'a.js'), body);
    const csv = [HEADER, row].join('\n');
    try { return checkLedger(root, csv); }
    finally { rmSync(root, { recursive: true, force: true }); }
}

test('a full read that names every line is accepted', () => {
    const { rows, failures } = withTree('a\nb\nc\n', 'a.js,3,read,1-3');
    assert.deepEqual(failures, []);
    assert.equal(rows, 1);
});

test('the header is checked, because a changed column order would be read as data', () => {
    const root = mkdtempSync(join(tmpdir(), 'ops-jsr-'));
    try {
        writeFileSync(join(root, 'a.js'), 'a\n');
        const { failures } = checkLedger(root, ['path,status,lines,ranges', 'a.js,read,1,1-1'].join('\n'));
        assert.equal(failures.includes('header must be ' + HEADER), true, failures.join(' | '));
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a status outside read and partial is not silently treated as one of them', () => {
    const { failures } = withTree('a\n', 'a.js,1,skimmed,1-1');
    assert.equal(failures.some((f) => f.startsWith('unknown status skimmed for a.js')), true, failures.join(' | '));
});

test('a ledger row for a file that is gone is a failure, not an empty read', () => {
    const root = mkdtempSync(join(tmpdir(), 'ops-jsr-'));
    try {
        const { failures } = checkLedger(root, [HEADER, 'gone.js,3,read,1-3'].join('\n'));
        assert.deepEqual(failures, ['missing file: gone.js']);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('the line count is checked against the file', () => {
    const { failures } = withTree('a\nb\n', 'a.js,9,read,1-9');
    assert.equal(failures.includes('a.js: ledger says 9 lines, file has 2'), true, failures.join(' | '));
});

// A row that says read without naming its span is the shape that let a real gap hide: the file is
// 'read' and no line is claimed.
test('a read row that admits it recorded no range is refused', () => {
    const { failures } = withTree('a\n', 'a.js,1,read,unrecorded');
    assert.equal(failures.includes('a.js: a full read still has to name its range'), true, failures.join(' | '));
});

test('a read row that leaves a line uncovered says which line', () => {
    const { failures } = withTree('a\nb\nc\n', 'a.js,3,read,1-2');
    assert.equal(failures.includes('a.js: claims read but line 3 is not covered'), true, failures.join(' | '));
});

test('a range written in a shape nobody can parse is named with what was written', () => {
    const { failures } = withTree('a\n', 'a.js,1,read,whole');
    assert.equal(failures.includes('a.js: bad range "whole"'), true, failures.join(' | '));
});

test('a partial row has to name what it read', () => {
    const empty = withTree('a\n', 'a.js,1,partial,');
    assert.equal(empty.failures.includes('a.js: a partial row must name the ranges it read'), true, empty.failures.join(' | '));
    const unrecorded = withTree('a\n', 'a.js,1,partial,unrecorded');
    assert.equal(unrecorded.failures.includes('a.js: a partial row must name the ranges it read'), true, unrecorded.failures.join(' | '));
});

test('a partial range outside the file is refused instead of clamped', () => {
    const { failures } = withTree('a\nb\n', 'a.js,2,partial,1-9');
    assert.equal(failures.includes('a.js: range 1-9 outside 1-2'), true, failures.join(' | '));
});

test('a partial row whose ranges are all unusable names no usable range', () => {
    const { failures } = withTree('a\nb\n', 'a.js,2,partial,9-1');
    assert.equal(failures.includes('a.js: range 9-1 outside 1-2'), true, failures.join(' | '));
    assert.equal(failures.includes('a.js: partial names no usable range'), true, failures.join(' | '));
});

test('the physical line count is what the ledger is compared with', () => {
    assert.equal(countLines(''), 0);
    assert.equal(countLines('a'), 1);
    assert.equal(countLines('a\n'), 1, 'a trailing newline is not a line of its own');
});
