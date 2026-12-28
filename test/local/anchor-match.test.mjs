// Anchors are matched by their words, so a reindent or a CRLF checkout no longer moves them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { countAnchor, replaceAnchor } from '../../scripts/anchor-match.mjs';

test('an exact anchor is found once', () => {
    const text = 'function f() {\n    return 1;\n}\n';
    assert.equal(countAnchor(text, 'return 1;'), 1);
});

test('indentation and line endings do not move an anchor', () => {
    const reindented = 'function f() {\r\n        return  1;\r\n}\r\n';
    assert.equal(countAnchor(reindented, 'return 1;'), 1, 'extra spaces and CRLF still match');
    assert.equal(countAnchor(reindented, '    return 1;'), 1, 'leading indentation in the anchor is ignored');
});

test('a multiline anchor survives a reformat', () => {
    const anchor = '.replace(A, x)\n        .replace(B, y)';
    const text = 'value\n            .replace(A, x)\n    .replace(B, y)\n';
    assert.equal(countAnchor(text, anchor), 1);
});

test('a missing anchor counts zero and changes nothing', () => {
    const text = 'const a = 1;\n';
    assert.equal(countAnchor(text, 'const b = 2;'), 0);
    assert.deepEqual(replaceAnchor(text, 'const b = 2;', 'x'), { text, replaced: 0 });
});

test('two occurrences are counted, and the caller can refuse the ambiguity', () => {
    const text = 'a(1);\nb(1);\n';
    assert.equal(countAnchor(text, '(1);'), 2);
});

test('a replacement keeps the surrounding indentation and lands once', () => {
    const text = 'function f() {\n    return 1;\n}\n';
    const { text: out, replaced } = replaceAnchor(text, 'return 1;', 'return 2;');
    assert.equal(replaced, 1);
    assert.equal(out, 'function f() {\n    return 2;\n}\n');
});
// An empty anchor would normalise to an empty needle, which matches at every offset. Every
// mutation in the table is applied through this function, so a match-everywhere bug would
// rewrite a whole file rather than one anchor.
test('an empty anchor matches nothing and replaces nothing', () => {
    assert.equal(countAnchor('abc def', ''), 0);
    assert.deepEqual(replaceAnchor('abc def', '', 'X'), { text: 'abc def', replaced: 0 });
    assert.equal(countAnchor('abc', '   '), 0, 'whitespace alone normalises to empty too');
});

// Two replacements applied in source order would shift the second offset by the length change of
// the first; the function walks them backwards for that reason.
test('two replacements in one text keep both offsets correct', () => {
    const { text, replaced } = replaceAnchor('aa bb aa cc aa', 'aa', 'ZZZ');
    assert.equal(replaced, 3);
    assert.equal(text, 'ZZZ bb ZZZ cc ZZZ');
});
