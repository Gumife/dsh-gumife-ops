/**
 * `compactRanges` is a gate, not a formatter: it renders the compact multi-file read only when
 * every requested range is fully evidenced, and returns `undefined` so the general renderer takes
 * over otherwise. The one existing assertion pinned a notice line; these pin the gate, because
 * letting a truncated or re-encoded result through does not throw -- it tells the model it has
 * lines it does not have.
 *
 * The outer value carries one read result per requested file; each of those carries the lines.
 * Every case below breaks exactly one precondition of the valid baseline.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { compactRanges } from '../../lib/projections/native/ranges.js';

const REVISION = 'a'.repeat(64);
const BASE = path.resolve('/work/tree');
const A = path.join(BASE, 'a.txt');
const B = path.join(BASE, 'b.txt');

const line = (text, number, file = A) => ({ path: file, line: number, text });

function fileValue(overrides = {}) {
    const lines = overrides.lines ?? [line('one', 1), line('two', 2), line('three', 3)];
    return {
        status: 'completed',
        truncated: false,
        failed: 0,
        path: A,
        revision: REVISION,
        lineCount: lines.length,
        nextOffset: 1 + lines.length,
        complete: true,
        items: lines,
        ...overrides,
        items_ignored: undefined,
    };
}

function outer(fileValues, overrides = {}) {
    return {
        status: 'completed',
        truncated: false,
        failed: 0,
        pending: 0,
        total: fileValues.length,
        nextIndex: fileValues.length,
        items: fileValues,
        ...overrides,
    };
}

const request = (extra = {}) => ({ files: [{ path: A, offset: 1, limit: 3 }], ...extra });

test('a fully evidenced range renders a header, the numbered lines and the revision footer', () => {
    const rendered = compactRanges(request(), outer([fileValue()]));
    assert.ok(Array.isArray(rendered));
    assert.equal(rendered[0], `=== FILE: ${JSON.stringify(A)} (Lines 1-3 of 3) ===`);
    assert.equal(rendered[1], '1|one');
    assert.equal(rendered[3], '3|three');
    assert.equal(rendered[4], `[revision=${REVISION}; end of file; complete=true]`);
    assert.equal(rendered.at(-1), '[Notice: 1/1 requested ranges returned.]');
});

test('the outer result has to agree with the request before any range is rendered', () => {
    const value = outer([fileValue()]);
    const broken = {
        'a reference instead of lines': { reference: { refId: 'x' } },
        'a storage error': { storageError: { code: 'EIO' } },
        'a truncated result': { truncated: true },
        'a failure count': { failed: 1 },
        'a pending job': { pending: 1 },
        'a total that disagrees': { total: 2 },
        'a continuation that disagrees': { nextIndex: 0 },
    };
    for (const [what, override] of Object.entries(broken)) {
        assert.equal(compactRanges(request(), { ...value, ...override }), undefined, what);
    }
    assert.equal(compactRanges({ files: [] }, value), undefined, 'no requested files');
    assert.equal(compactRanges({ files: 'a' }, value), undefined, 'files is not an array');
    assert.equal(compactRanges(request(), { ...value, items: 'x' }), undefined, 'items is not an array');
    assert.equal(compactRanges({ files: [{ path: A, offset: 1, limit: 3 }, { path: B, offset: 1, limit: 1 }] }, value),
        undefined, 'a requested file with no result');
});

test('one unproven file result falls back for the whole answer', () => {
    const broken = {
        'a status that is not completed': { status: 'partial' },
        'an error': { error: { code: 'EIO' } },
        'a reference': { reference: { refId: 'x' } },
        'a storage error': { storageError: { code: 'EIO' } },
        'a truncated file': { truncated: true },
        'a named truncation reason': { truncatedBy: 'row-limit' },
        'a next action': { nextAction: 'narrow the range' },
        'metadata warnings': { metadataWarnings: ['x'] },
        'a failure count': { failed: 1 },
        'an unknown line count': { lineCount: '3' },
        'an unknown next offset': { nextOffset: null },
        'a relative path': { path: 'a.txt' },
        'a revision that is not a sha256': { revision: 'abc' },
        'items that are not lines': { items: 'x' },
    };
    for (const [what, override] of Object.entries(broken)) {
        const single = fileValue(override);
        const value = outer([single], { total: 1, nextIndex: 1 });
        assert.equal(compactRanges(request(), value), undefined, what);
    }
});

test('a requested range whose bounds are not positive integers is not rendered', () => {
    const value = outer([fileValue()]);
    for (const [what, extra] of Object.entries({
        'offset 0': { offset: 0, limit: 3 },
        'limit 0': { offset: 1, limit: 0 },
        'a fractional offset': { offset: 1.5, limit: 3 },
    })) {
        assert.equal(compactRanges({ files: [{ path: A, ...extra }] }, value), undefined, what);
    }
    // A window that is internally consistent is the case where only the bound rule can refuse it:
    // with offset 0 the numbers run 0,1,2 and with limit 0 the page holds no lines and is complete
    // by its own arithmetic, so a dropped bound check would render either one.
    const zeroOffset = fileValue({ lines: [line('one', 0), line('two', 1), line('three', 2)], lineCount: 3, nextOffset: 3, complete: false });
    assert.equal(compactRanges({ files: [{ path: A, offset: 0, limit: 3 }] }, outer([zeroOffset])), undefined,
        'a consistent window starting at line 0 is still not a range');
    const zeroLimit = fileValue({ lines: [], lineCount: 3, nextOffset: 1, complete: false });
    assert.equal(compactRanges({ files: [{ path: A, offset: 1, limit: 0 }] }, outer([zeroLimit])), undefined,
        'a consistent empty limit is still not a range');
});

test('the line count, the continuation and the complete flag are cross-checked against the window', () => {
    const short = fileValue({ lines: [line('one', 1), line('two', 2)], lineCount: 2, nextOffset: 3, complete: true });
    assert.ok(Array.isArray(compactRanges(request(), outer([short]))), 'a file shorter than the limit is one complete page');
    const partial = fileValue({ lineCount: 9, nextOffset: 4, complete: false });
    assert.ok(Array.isArray(compactRanges(request(), outer([partial]))), 'a full window of a longer file is renderable');
    const lyingAboutTheEnd = fileValue({ lineCount: 9, nextOffset: 4, complete: true });
    assert.equal(compactRanges(request(), outer([lyingAboutTheEnd])), undefined, 'the window stops before the end but claims to reach it');
    const wrongContinuation = fileValue({ nextOffset: 9 });
    assert.equal(compactRanges(request(), outer([wrongContinuation])), undefined, 'the continuation does not follow the window');
    const wrongComplete = fileValue({ complete: false });
    assert.equal(compactRanges(request(), outer([wrongComplete])), undefined, 'the window reaches the end but claims otherwise');
});

test('every rendered line has to be the line at its position in its own file', () => {
    const wrongNumber = fileValue({ lines: [line('one', 2), line('two', 3), line('three', 4)] });
    assert.equal(compactRanges(request(), outer([wrongNumber])), undefined, 'the first line is numbered 2');
    const hex = fileValue({ lines: [line('one', 1), { path: A, line: 2, text: '4142', view: 'hex' }, line('three', 3)] });
    assert.equal(compactRanges(request(), outer([hex])), undefined, 'a hex view cannot be renumbered as text');
    const cut = fileValue({ lines: [line('one', 1), { path: A, line: 2, text: 'tw', truncatedInLine: true }, line('three', 3)] });
    assert.equal(compactRanges(request(), outer([cut])), undefined, 'a cut line is not the line');
    const notText = fileValue({ lines: [line('one', 1), { path: A, line: 2, text: 2 }, line('three', 3)] });
    assert.equal(compactRanges(request(), outer([notText])), undefined, 'text has to be a string');
    const warned = fileValue({ lines: [line('one', 1), { path: A, line: 2, text: 'two', metadataWarnings: ['x'] }, line('three', 3)] });
    assert.equal(compactRanges(request(), outer([warned])), undefined, 'a line with warnings is not plain text');
});

test('a shared parent becomes one base line and the headers keep only the basename', () => {
    const value = outer([
        fileValue({ path: A, lines: [line('one', 1)], lineCount: 1, nextOffset: 2 }),
        fileValue({ path: B, lines: [line('two', 1, B)], lineCount: 1, nextOffset: 2 }),
    ]);
    const files = [{ path: A, offset: 1, limit: 1 }, { path: B, offset: 1, limit: 1 }];
    const rendered = compactRanges({ files }, value);
    assert.equal(rendered[0], `[Base: ${JSON.stringify(BASE)}]`);
    assert.equal(rendered[1], '=== FILE: "a.txt" (Lines 1-1 of 1) ===');
    assert.equal(rendered.at(-1), '[Notice: 2/2 requested ranges returned.]');
});

test('files under different parents are named in full and get no base line', () => {
    const other = path.resolve('/work/elsewhere/b.txt');
    const value = outer([
        fileValue({ path: A, lines: [line('one', 1)], lineCount: 1, nextOffset: 2 }),
        fileValue({ path: other, lines: [line('two', 1, other)], lineCount: 1, nextOffset: 2 }),
    ]);
    const files = [{ path: A, offset: 1, limit: 1 }, { path: other, offset: 1, limit: 1 }];
    const rendered = compactRanges({ files }, value);
    assert.doesNotMatch(rendered[0], /^\[Base:/u);
    assert.equal(rendered[0], `=== FILE: ${JSON.stringify(A)} (Lines 1-1 of 1) ===`);
});

test('an empty file and an empty window are told apart', () => {
    const emptyFile = fileValue({ lines: [], lineCount: 0, nextOffset: 1, complete: true });
    const renderedEmpty = compactRanges(request(), outer([emptyFile]));
    assert.ok(Array.isArray(renderedEmpty));
    assert.match(renderedEmpty[0], /\(Lines none of 0\)/u);
    assert.equal(renderedEmpty[1], '(empty file)');
    const emptyWindow = fileValue({ lines: [], lineCount: 5, nextOffset: 9, complete: true });
    const renderedWindow = compactRanges({ files: [{ path: A, offset: 9, limit: 3 }] }, outer([emptyWindow]));
    assert.match(renderedWindow[0], /\(Lines none of 5\)/u);
    assert.equal(renderedWindow[1], '(no lines in this range)');
    assert.equal(renderedWindow[2], `[revision=${REVISION}; end of file; complete=true]`);
});

test('the escape notice counts escaped lines, not files', () => {
    const tab = String.fromCharCode(9);
    const value = outer([fileValue({ lines: [line(`a${tab}b`, 1), line(`c${tab}d`, 2), line('plain', 3)] })]);
    const rendered = compactRanges(request(), value);
    assert.ok(Array.isArray(rendered));
    const notice = rendered.find((entry) => entry.includes('reversible escapes'));
    assert.ok(notice, 'an escaped render must be announced');
    assert.match(notice, /^\[Notice: 2 rendered line\(s\) use reversible escapes;/u);
});
