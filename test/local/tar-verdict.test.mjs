/** The tar verdict names the fault: missing tar, a tar that cannot start, or an unreadable archive. */
import { strict as assert } from 'node:assert';
import test from 'node:test';

import { classifyTarFailure } from '../../lib/release/tar-listing.js';

const done = (stdout = 'a\nb\n') => ({ status: 0, stdout, stderr: '' });
const failed = (stderr) => ({ status: 1, stdout: '', stderr });

test('a listing that worked is not a failure', () => {
    assert.deepEqual(classifyTarFailure(done(), done()), { ok: true });
});

test('a missing tar says so, and keeps the install hint', () => {
    const plain = { status: null, stdout: '', stderr: '', error: { code: 'ENOENT' } };
    const verdict = classifyTarFailure(plain, plain);
    assert.equal(verdict.ok, false);
    assert.match(verdict.problem, /could not be started \(ENOENT\)/u);
    assert.match(verdict.next, /install tar/u);
});

test('a tar that exists but cannot run is not reported as a missing tar', () => {
    const plain = { status: null, stdout: '', stderr: '', error: { code: 'EACCES' } };
    const verdict = classifyTarFailure(plain, plain);
    assert.match(verdict.problem, /EACCES/u);
    assert.doesNotMatch(verdict.next, /install tar/u);
    assert.match(verdict.next, /permissions/u);
});

test('two different failures name both, and point at the archive first', () => {
    const plain = failed('tar: This does not look like a tar archive');
    const forced = failed('tar: Option --force-local is not supported');
    const verdict = classifyTarFailure(plain, forced);
    assert.match(verdict.problem, /does not look like a tar archive/u);
    assert.match(verdict.next, /both tar forms failed/u);
    assert.match(verdict.next, /suspect the archive/u);
});

test('one failure is not doubled in the message', () => {
    // Two results with the same complaint, as two objects: the production shape when the retry fails
    // the same way.
    const plain = failed('tar: Failed to open');
    const retry = failed('tar: Failed to open');
    const verdict = classifyTarFailure(plain, retry);
    assert.equal(verdict.problem.match(/Failed to open/gu)?.length, 1);
    assert.match(verdict.next, /cannot read this archive/u);
});
