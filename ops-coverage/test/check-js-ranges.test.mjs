/** Reproduce the hole that let three rows claim a partial read without naming any range. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkLedger, HEADER } from '../check-js-ranges.mjs';

function fixture(...rows) {
  const dir = mkdtempSync(join(tmpdir(), 'ops-ledger-'));
  mkdirSync(join(dir, 'lib'), { recursive: true });
  writeFileSync(join(dir, 'lib', 'a.js'), 'one\ntwo\nthree\n');
  return { dir, csvText: [HEADER, ...rows].join('\n') + '\n' };
}

test('a partial row that names no range fails the ledger', () => {
  const { dir, csvText } = fixture('lib/a.js,3,partial,unrecorded');
  const { failures } = checkLedger(dir, csvText);
  assert.deepEqual(failures, ['lib/a.js: a partial row must name the ranges it read']);
});

test('a partial row with an out-of-file range fails the ledger', () => {
  const { dir, csvText } = fixture('lib/a.js,3,partial,1-9');
  const { failures } = checkLedger(dir, csvText);
  assert.match(failures.join('|'), /range 1-9 outside 1-3/);
});

test('a partial row naming a real range passes', () => {
  const { dir, csvText } = fixture('lib/a.js,3,partial,1-2');
  assert.deepEqual(checkLedger(dir, csvText), { rows: 1, failures: [] });
});

test('a read row still has to cover every line', () => {
  const { dir, csvText } = fixture('lib/a.js,3,read,1-2');
  assert.match(checkLedger(dir, csvText).failures.join('|'), /line 3 is not covered/);
});
