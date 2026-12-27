/**
 * Two pieces of `lib/disk/measure.js` had no assertions at all.
 *
 * `combineMeasures` merges several measurements into one report row, and nothing imported it: a
 * merge that undercounts bytes, drops a skipped entry, or lets a later part silently erase an
 * earlier bucket produces a plausible-looking number that nobody can check against the disk.
 *
 * `insideRoot` is the boundary rule. It decides whether a walk may look at a directory at all;
 * when it says yes to something outside, the measurement includes bytes the caller never asked
 * about, and when it says no to the root itself the row reads zero with no reason given.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { combineMeasures, measureFamily, measureTree } from '../../lib/disk/measure.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const work = path.join(ROOT, '.scratch');
fs.mkdirSync(work, { recursive: true });

const part = (overrides = {}) => ({
    bytes: 0, files: 0, count: 0, ageMs: null, samples: [], skipped: [], skippedCount: 0,
    truncated: false, buckets: {}, ...overrides,
});

test('merging nothing is the empty measurement, not undefined fields', () => {
    assert.deepEqual(combineMeasures([]), part());
});

test('every count is summed, including the ones that never shrink', () => {
    const merged = combineMeasures([
        part({ bytes: 10, files: 2, count: 3, skippedCount: 1 }),
        part({ bytes: 5, files: 1, count: 4, skippedCount: 2 }),
    ]);
    assert.equal(merged.bytes, 15);
    assert.equal(merged.files, 3);
    assert.equal(merged.count, 7);
    assert.equal(merged.skippedCount, 3);
});

test('one truncated part truncates the merge, and no part means no truncation', () => {
    assert.equal(combineMeasures([part(), part({ truncated: true })]).truncated, true);
    assert.equal(combineMeasures([part(), part()]).truncated, false);
});

test('the reported lists stay bounded even when one part is larger than the limit', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ path: `s${index}`, reason: 'unreadable', code: null }));
    const samples = Array.from({ length: 8 }, (_, index) => ({ path: `p${index}`, bytes: index }));
    const merged = combineMeasures([part({ skipped: many, skippedCount: 12, samples })]);
    assert.equal(merged.skipped.length, 10, 'the skip list is capped at ten');
    assert.equal(merged.skippedCount, 12, 'but the count still says how many there were');
    assert.equal(merged.samples.length, 5, 'the sample list is capped at five');
    assert.equal(merged.skipped[0].path, 's0');
});

test('the age of the merged row is the oldest part, and a zero age is a real age', () => {
    assert.equal(combineMeasures([part({ ageMs: 5 }), part({ ageMs: 9 })]).ageMs, 9);
    assert.equal(combineMeasures([part({ ageMs: 7 }), part({ ageMs: null })]).ageMs, 7);
    assert.equal(combineMeasures([part({ ageMs: 0 }), part({ ageMs: null })]).ageMs, 0,
        'a file touched at the moment of the measurement is not an absent age');
    assert.equal(combineMeasures([part(), part()]).ageMs, null, 'no age at all stays null');
});

test('buckets are unioned, and the later part wins a shared key', () => {
    const merged = combineMeasures([
        part({ buckets: { first: { bytes: 1 }, shared: { bytes: 2 } } }),
        part({ buckets: { shared: { bytes: 3 }, last: { bytes: 4 } } }),
    ]);
    assert.deepEqual(merged.buckets, { first: { bytes: 1 }, shared: { bytes: 3 }, last: { bytes: 4 } });
});

test('a merge does not rewrite the parts it was given', () => {
    const left = part({ bytes: 1, skipped: [{ path: 'a', reason: 'x', code: null }], skippedCount: 1 });
    const right = part({ bytes: 2, samples: [{ path: 'b', bytes: 2 }] });
    const beforeLeft = JSON.parse(JSON.stringify(left));
    const beforeRight = JSON.parse(JSON.stringify(right));
    combineMeasures([left, right]);
    assert.deepEqual(left, beforeLeft);
    assert.deepEqual(right, beforeRight);
});

test('a tree outside its boundary is reported as out-of-root and never walked', () => {
    const root = fs.mkdtempSync(path.join(work, 'measure-boundary-'));
    try {
        const boundary = path.join(root, 'inside');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(boundary, { recursive: true });
        fs.mkdirSync(outside, { recursive: true });
        fs.writeFileSync(path.join(outside, 'payload.bin'), 'x'.repeat(64));
        const result = measureTree(outside, { boundary });
        assert.equal(result.bytes, 0, 'nothing outside the boundary is counted');
        assert.equal(result.files, 0);
        assert.equal(result.skippedCount, 1);
        assert.deepEqual(result.skipped[0], { path: path.resolve(outside), reason: 'out-of-root', code: null });
        const inside = measureTree(boundary, { boundary });
        assert.equal(inside.skippedCount, 0, 'the boundary is inside itself');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a family walk defaults its boundary to the parent it was given', () => {
    const root = fs.mkdtempSync(path.join(work, 'measure-family-'));
    try {
        fs.writeFileSync(path.join(root, 'a-1.bin'), 'abc');
        fs.mkdirSync(path.join(root, 'a-2.bin'), { recursive: true });
        fs.writeFileSync(path.join(root, 'a-2.bin', 'inner.bin'), 'de');
        const measured = measureFamily(root, /^a-/u);
        assert.equal(measured.bytes, 5, 'both the file and the directory contents count');
        assert.equal(measured.skippedCount, 0);
        const elsewhere = measureFamily(root, /^a-/u, { boundary: path.join(root, 'a-2.bin') });
        assert.equal(elsewhere.skippedCount, 1);
        assert.equal(elsewhere.skipped[0].reason, 'out-of-root');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});
