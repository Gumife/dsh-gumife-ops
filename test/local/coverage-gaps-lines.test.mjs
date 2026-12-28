// `ops-coverage/coverage-gaps.mjs` answers "which lines never ran". The arithmetic that maps V8's
// byte ranges onto line numbers was inline, so an off-by-one would have silently moved the answer
// without anything to notice. `lineGaps` is that arithmetic as a function of (text, spans).
import assert from 'node:assert/strict';
import test from 'node:test';
import { lineGaps } from '../../ops-coverage/coverage-gaps.mjs';

const TEXT = 'aaa\nbbb\nccc\n'; // line starts at 0, 4, 8; a trailing newline closes the last line

test('an empty file has no lines and no gaps', () => {
    assert.deepEqual(lineGaps('', []), { lineCount: 0, covered: 0, gaps: [] });
});

test('with no executed range every line is a gap', () => {
    assert.deepEqual(lineGaps(TEXT, []), { lineCount: 3, covered: 0, gaps: [1, 2, 3] });
});

test('a range covering the whole file leaves no gap', () => {
    assert.deepEqual(lineGaps(TEXT, [[0, TEXT.length]]), { lineCount: 3, covered: 3, gaps: [] });
});

test('a range over the first line only covers that line', () => {
    assert.deepEqual(lineGaps(TEXT, [[0, 4]]), { lineCount: 3, covered: 1, gaps: [2, 3] });
});

// The boundary that decides the whole answer: a range that ends exactly where a line starts does
// not cover that line. Reading it as inclusive would report the next line as executed.
test('a range ending exactly at a line start does not cover the following line', () => {
    assert.deepEqual(lineGaps(TEXT, [[0, 4]]), { lineCount: 3, covered: 1, gaps: [2, 3] }, 'ending at 4 covers line 1 only');
    assert.deepEqual(lineGaps(TEXT, [[0, 5]]), { lineCount: 3, covered: 2, gaps: [3] }, 'reaching into line 2 covers it');
});

// A range that starts inside a line does not make that line executed: the line's first byte ran
// outside the range, which is exactly the case a partial statement produces.
test('a range starting inside a line does not cover that line', () => {
    assert.deepEqual(lineGaps(TEXT, [[2, 6]]), { lineCount: 3, covered: 1, gaps: [1, 3] });
});

test('ranges are sorted before use, so their order in the report does not matter', () => {
    const ordered = lineGaps(TEXT, [[0, 4], [8, 11]]);
    const shuffled = lineGaps(TEXT, [[8, 11], [0, 4]]);
    assert.deepEqual(shuffled, ordered);
    assert.deepEqual(ordered, { lineCount: 3, covered: 2, gaps: [2] });
});

test('adjacent ranges cover the lines between them', () => {
    assert.deepEqual(lineGaps(TEXT, [[0, 4], [4, 8]]), { lineCount: 3, covered: 2, gaps: [3] });
});

test('a last line without a trailing newline is still a line', () => {
    assert.deepEqual(lineGaps('aaa\nbbb', [[0, 3]]), { lineCount: 2, covered: 1, gaps: [2] });
    assert.deepEqual(lineGaps('aaa\nbbb', [[0, 7]]), { lineCount: 2, covered: 2, gaps: [] });
});

test('the gap list is line numbers, starting at one', () => {
    const { gaps } = lineGaps('a\nb\nc\nd\n', [[0, 2], [6, 8]]);
    assert.deepEqual(gaps, [2, 3], 'lines are numbered the way an editor numbers them');
});
