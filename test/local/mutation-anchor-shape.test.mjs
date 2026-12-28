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

// node reads everything after the script path as that script's arguments, so a trailing
// `--test-name-pattern` is handed to the test file and ignored: the trailing form and no flag at
// all produced the same five failures (measured 2026-12-28). The flag has to be first, and no
// entry may carry it any other way -- otherwise a mutation that breaks several checks is again
// attributed to whichever one happened to fail first.
test('the narrowing flag is placed where node actually reads it', async () => {
    const { gateArgv } = await import('../../scripts/mutate-gates.mjs');
    assert.deepEqual(
        gateArgv(['--test', 'a.test.mjs', '--test-name-pattern', 'x']),
        ['--test-name-pattern', '(?:x)', '--test', 'a.test.mjs'], 'the flag comes before the file');
    assert.deepEqual(gateArgv(['--test', 'a.test.mjs']), ['--test', 'a.test.mjs'], 'no narrowing keeps the plain form');
    assert.equal(
        gateArgv(['--test', 'a.test.mjs', '--test-name-pattern', 'needs (M6)'])[1],
        '(?:needs \\(M6\\))', 'a gate is prose, so it is escaped before node reads it as a pattern');
    assert.ok(
        !gateArgv(['--test', 'a.test.mjs', '--test-name-pattern', '--help prints the usage block'])[1].startsWith('-'),
        'a gate that begins with a dash is wrapped, or node reads it as another option and exits 9');
    const narrowed = MUTATIONS.filter((item) => item.command[2] === '--test-name-pattern');
    assert.ok(narrowed.length > 0, 'some entries narrow their run');
    for (const item of narrowed)
        assert.equal(gateArgv(item.command)[0], '--test-name-pattern', item.id + ' would run the whole file and stay late');
});

