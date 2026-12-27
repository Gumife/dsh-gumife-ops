// A mutation anchor is a slice of the file it mutates. Since 2026-12-19 (`scripts/anchor-match.mjs`)
// indentation and line endings no longer move one, so what remains is content: a long anchor still
// dies the moment anyone edits a character inside it. This test keeps that kind of anchor from
// spreading: a new one must be one short line, not a 399-character block.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MUTATIONS } from '../../scripts/mutate-gates.mjs';

/** Measured 2026-12-19: nine anchors are multiline or longer than 120 characters. May shrink only. */
const FRAGILE = new Set([
    'cargo-falls-back-silently',
    'prepare-throws-sync',
    'mask-only-assignments',
    'fail-verdict-drops-duration',
    'parent-exit-status-dropped-adapter',
    'parent-exit-status-dropped-died',
    'verify-suite-stamps-a-failure',
    'retire-waits-for-reap',
    'retire-not-persisted',
    'cache-grant-root-blind',
]);
const LIMIT = 120;

test('a new mutation anchor is one short line', () => {
    const offenders = MUTATIONS
        .filter((item) => typeof item.find === 'string')
        .filter((item) => !FRAGILE.has(item.id))
        .filter((item) => item.find.includes('\n') || item.find.length > LIMIT)
        .map((item) => item.id + ' (' + item.find.length + (item.find.includes('\n') ? ', multiline' : '') + ')');
    assert.deepEqual(offenders, [], 'these anchors would break on a reformat: ' + offenders.join(', '));
});

test('the fragile-anchor debt is exactly the measured nine', () => {
    const fragile = MUTATIONS.filter((item) => typeof item.find === 'string')
        .filter((item) => item.find.includes('\n') || item.find.length > LIMIT)
        .map((item) => item.id);
    assert.deepEqual(fragile.sort(), [...FRAGILE].sort(), 'the fragile set changed; update the allowlist so it can only shrink');
});
// runCommand passes only rest[0] to node, so a second `--test` in a command is dropped and the
// entry reports `survived` for an assertion in a file nobody ran. Two entries shipped that way.
test('every mutation runs exactly one test file', async () => {
    const { oneFileViolations } = await import('../../scripts/mutate-gates.mjs');
    assert.deepEqual(oneFileViolations(MUTATIONS), [], 'a mutation names more than one test file');
    assert.deepEqual(
        oneFileViolations([{ id: 'probe', command: ['--test', 'a.test.mjs', '--test', 'b.test.mjs'] }]),
        ['probe'], 'and the rule still reports one that does');
});

