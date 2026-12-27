/**
 * A duration is the number most likely to be repeated as a constant: "about 15 ms" was written
 * down, then the machine changed and nobody re-ran the measurement. The rule is narrow on purpose
 * -- only lines carrying an `N ms` claim are checked, and carrying a date or the word snapshot is
 * enough, because the point is to make the reader ask where the number came from.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const DOCS = ['README.md', 'README.en.md', 'docs/STATE.md'];
const CLAIM = /\d+(?:\.\d+)?\s?ms\b/;
const MARKED = /20\d\d-\d\d-\d\d|快照|snapshot/i;

test('every duration a living document states carries a date or a snapshot marker', () => {
    const unmarked = [];
    for (const rel of DOCS) {
        const lines = readFileSync(join(root, rel), 'utf8').split('\n');
        lines.forEach((line, index) => {
            if (!CLAIM.test(line)) return;
            if (MARKED.test(line)) return;
            unmarked.push(rel + ':' + (index + 1));
        });
    }
    assert.deepEqual(unmarked, [], 'a duration without a date or a snapshot marker: ' + unmarked.join(', '));
});
