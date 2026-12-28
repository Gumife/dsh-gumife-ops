/**
 * `lib/publication/reentry.js` retries a publication that the session refused with a re-entry error.
 * Its retry loop needs a live host, but the four queries it exposes do not: how an error is
 * described, what an untracked lease reports, and whether readiness for one resolves or hangs.
 * Those are the answers a caller acts on, and they were unobserved.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    publicationError, publicationLeaseError, publicationLeaseState, publicationPending, publicationReady,
} from '../../lib/publication/reentry.js';

test('an error is described by its message, even when it only looks like one', () => {
    assert.equal(publicationError(new Error('boom')), 'boom');
    assert.equal(publicationError({ message: 'looks like an error' }), 'looks like an error', 'the message is read, not the object');
    assert.equal(publicationError('plain'), 'plain');
    assert.equal(publicationError(undefined), 'undefined');
    assert.equal(publicationError(42), '42');
});

test('an unprintable error still gets a sentence instead of a crash', () => {
    const hostile = { get message() { throw new Error('no message for you'); } };
    assert.equal(publicationError(hostile), '<unprintable publication error>');
});

test('an untracked lease is failed rather than pending, and says why', () => {
    assert.equal(publicationLeaseState({}), 'failed', 'readiness must not be inferred from a missing entry');
    assert.equal(publicationPending({}), false, 'not pending, so callers cannot read it as landed');
    const error = publicationLeaseError({});
    assert.ok(error instanceof Error);
    assert.match(error.message, /not tracked/u);
});

test('readiness for an untracked lease resolves instead of hanging', async () => {
    assert.equal(await publicationReady({}), undefined);
});
