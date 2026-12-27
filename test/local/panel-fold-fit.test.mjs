/**
 * Two pure helpers in `lib/panel/fold.js` had no test at all: `parseAppendLog`, which turns a
 * possibly corrupted NDJSON append log into records plus a count of what it could not read, and
 * `fitDocument`, which shrinks the panel document until it fits the byte cap.
 *
 * Both fail quietly. A malformed line that is dropped without being counted makes a damaged
 * session look clean (`degraded` stays false); a fit that trims rows without saying so, or that
 * counts characters where the cap counts bytes, produces a document that looks complete while the
 * panel shows a shorter history than the one on disk.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { fitDocument, parseAppendLog } from '../../lib/panel/fold.js';

const row = (seq, text = `row-${seq}`) => ({ seq, text });
function document(conversation, trace, limits = {}) {
    return { metrics: { turns: 3, usage: { grandTotal: 42 } }, conversation, trace, limits };
}

test('a log with blank lines and a trailing newline is read, not counted as damage', () => {
    const text = '{"seq":1}\n\n   \n{"seq":2}\n';
    assert.deepEqual(parseAppendLog(text), { records: [{ seq: 1 }, { seq: 2 }], malformed: 0 });
    assert.deepEqual(parseAppendLog(''), { records: [], malformed: 0 });
});

test('a line that is not an object is damage, and the next line still parses', () => {
    const text = ['{"seq":1}', '[1,2]', 'null', '42', '"text"', 'not json', '{"seq":2}'].join('\n');
    const parsed = parseAppendLog(text);
    assert.deepEqual(parsed.records, [{ seq: 1 }, { seq: 2 }], 'the readable records survive the damage around them');
    assert.equal(parsed.malformed, 5, 'every unreadable line is counted once');
});

test('a document already under the cap is returned untouched', () => {
    const doc = document([row(1)], [row(2)], { trimmed: false, trimmedRows: 0 });
    const before = JSON.stringify(doc);
    const fitted = fitDocument(doc, 100_000);
    assert.equal(fitted.text, before);
    assert.equal(fitted.bytes, Buffer.byteLength(before, 'utf8'));
    assert.equal(fitted.trimmedRows, 0);
    assert.equal(doc.limits.trimmed, false, 'nothing was trimmed, so nothing claims to be');
    assert.equal(doc.conversation.length, 1);
    assert.equal(doc.trace.length, 1);
});

test('the cap counts bytes, so a multibyte row is trimmed earlier than its length suggests', () => {
    const wide = Array.from({ length: 40 }, (_, index) => row(index, '中文'.repeat(20)));
    const doc = document(wide.slice(), [], { trimmed: false, trimmedRows: 0 });
    const whole = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    const characters = JSON.stringify(doc).length;
    const cap = Math.floor((whole + characters) / 2);
    assert.ok(cap < whole && cap > characters, 'the cap sits between the character and byte counts');
    const fitted = fitDocument(doc, cap);
    assert.ok(fitted.trimmedRows > 0, 'a fit that measures characters would have kept every row');
    assert.ok(fitted.bytes <= cap, 'the fitted text really fits');
    assert.equal(fitted.bytes, Buffer.byteLength(fitted.text, 'utf8'));
});

test('rows are dropped from the front, and the metrics stay whole', () => {
    const conversation = Array.from({ length: 50 }, (_, index) => row(index, 'x'.repeat(50)));
    const trace = Array.from({ length: 200 }, (_, index) => row(index, 'y'.repeat(50)));
    const doc = document(conversation.slice(), trace.slice(), { trimmed: false, trimmedRows: 0 });
    const metrics = JSON.stringify(doc.metrics);
    const fitted = fitDocument(doc, 2_000);
    assert.ok(fitted.trimmedRows > 0);
    assert.equal(JSON.stringify(doc.metrics), metrics, 'the accounting is never the thing that is dropped');
    assert.equal(doc.trace.length + doc.conversation.length + fitted.trimmedRows, 250, 'every removed row is counted once');
    const kept = doc.trace.length > 0 ? doc.trace : doc.conversation;
    if (kept.length > 0) {
        const keptSeqs = kept.map((entry) => entry.seq);
        assert.deepEqual(keptSeqs, [...keptSeqs].sort((a, b) => a - b), 'the survivors keep their order');
        const lastSeq = keptSeqs.at(-1);
        assert.equal(lastSeq, kept === doc.trace ? trace.length - 1 : conversation.length - 1, 'the newest row survives');
    }
});

test('the longer of the two views is the one that gives way', () => {
    const doc = document(
        Array.from({ length: 3 }, (_, index) => row(index, 'x'.repeat(40))),
        Array.from({ length: 30 }, (_, index) => row(index, 'y'.repeat(40))),
        { trimmed: false, trimmedRows: 0 },
    );
    const whole = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    fitDocument(doc, Math.floor(whole * 0.6));
    assert.ok(doc.trace.length < 30, 'the trace had the most rows, so it lost some');
    assert.equal(doc.conversation.length, 3, 'and the shorter view was left alone');
});

test('at equal view sizes the trace gives way first', () => {
    const doc = document(
        Array.from({ length: 10 }, (_, index) => row(index, 'x'.repeat(40))),
        Array.from({ length: 10 }, (_, index) => row(index, 'y'.repeat(40))),
        { trimmed: false, trimmedRows: 0 },
    );
    const whole = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    const fitted = fitDocument(doc, whole - 1);
    assert.equal(fitted.trimmedRows, 1, 'a one-byte overshoot costs exactly one row');
    assert.equal(doc.trace.length, 9, 'the trace is the view that gives way at a tie');
    assert.equal(doc.conversation.length, 10);
});

test('the reported trim is written into the document it returns', () => {
    const doc = document(
        Array.from({ length: 30 }, (_, index) => row(index, 'x'.repeat(40))),
        [],
        { trimmed: false, trimmedRows: 0 },
    );
    const fitted = fitDocument(doc, 800);
    assert.ok(fitted.trimmedRows > 0);
    const readBack = JSON.parse(fitted.text);
    assert.equal(readBack.limits.trimmed, true, 'the text says it was trimmed');
    assert.equal(readBack.limits.trimmedRows, fitted.trimmedRows, 'and says how much');
    assert.equal(doc.limits.trimmedRows, fitted.trimmedRows, 'the caller is left holding the same number');
});

test('a cap below every row still terminates and says what it kept', () => {
    const doc = document([row(1, 'x'.repeat(500))], [row(2, 'y'.repeat(500))], { trimmed: false, trimmedRows: 0 });
    const fitted = fitDocument(doc, 1);
    assert.equal(doc.conversation.length, 0);
    assert.equal(doc.trace.length, 0);
    assert.equal(fitted.trimmedRows, 2);
    assert.ok(fitted.bytes > 1, 'an empty document still has its metrics, so the byte count stays honest');
    assert.equal(fitted.bytes, Buffer.byteLength(fitted.text, 'utf8'));
});
