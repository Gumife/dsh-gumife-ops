/**
 * The result lifecycle owns three promises a caller depends on: one live session per identity, a
 * cleanup that runs before the identity is forgotten, and a cancellation that never reaches the
 * worker. Nothing pinned any of them, and each failure is silent: a second object wearing the same
 * id inherits another session authority, a leaked cache root survives the session, and a cancelled
 * call still spawns.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { CLEANUP_CONCURRENCY, expireResultSession, registerResultCleanup, resultSessionNonce, withResultSession } from '../../lib/kernel/result-lifecycle.js';

const makeCtx = () => { const warnings = []; return { root: {}, warnings, logger: { warn: (line) => warnings.push(line), error: () => {} } }; };
const session = (id) => ({ id });

test('one identity means one live session, and a second object is refused', () => {
    const ctx = makeCtx(), first = session('s1');
    const nonce = resultSessionNonce(ctx, first);
    assert.equal(resultSessionNonce(ctx, first), nonce, 'the same object keeps its nonce');
    assert.match(nonce, /^[0-9a-f-]{36}$/u);
    assert.throws(() => resultSessionNonce(ctx, session('s1')), /Another live session owns this identity/u,
        'a reopened object with the same id must not inherit the binding');
    assert.notEqual(resultSessionNonce(ctx, session('s2')), nonce, 'a different id is a different session');
});

test('expiry and closing are told apart, so a caller can retry neither', async () => {
    const ctx = makeCtx(), closing = session('c1');
    resultSessionNonce(ctx, closing);
    const barrier = expireResultSession(ctx, closing, false);
    assert.throws(() => resultSessionNonce(ctx, closing), /Result session is closing/u);
    await barrier;
    assert.equal(resultSessionNonce(ctx, closing).length, 36, 'a closed-but-not-expired session may reopen');
    const disposed = session('c2');
    resultSessionNonce(ctx, disposed);
    await expireResultSession(ctx, disposed);
    assert.throws(() => resultSessionNonce(ctx, disposed), /Result session has expired/u);
});

test('cleanup runs before the session is forgotten, and a failure is reported not hidden', async () => {
    const ctx = makeCtx(), owned = session('u1');
    const ran = [];
    registerResultCleanup(ctx, owned, 'a', () => { ran.push('a'); });
    registerResultCleanup(ctx, owned, 'b', () => { throw new Error('EBUSY: in use'); });
    await expireResultSession(ctx, owned);
    assert.deepEqual(ran, ['a']);
    assert.equal(ctx.warnings.length, 1);
    assert.match(ctx.warnings[0], /\(eperm\)/u, 'the reason vocabulary reaches the operator message');
});

test('a wide session does not purge every root at once', async () => {
    const ctx = makeCtx(), owned = session('w1');
    let active = 0, peak = 0; const purged = [];
    for (let index = 0; index < CLEANUP_CONCURRENCY * 2 + 1; index += 1) {
        registerResultCleanup(ctx, owned, 'k' + index, async () => {
            purged.push(index);
            active += 1;
            peak = Math.max(peak, active);
            await new Promise((resolve) => setTimeout(resolve, 5));
            active -= 1;
        });
    }
    await expireResultSession(ctx, owned);
    assert.equal(peak, CLEANUP_CONCURRENCY);
    assert.equal(purged.length, CLEANUP_CONCURRENCY * 2 + 1, 'every root is purged, not only the first batch');
    assert.equal(new Set(purged).size, purged.length, 'and none of them twice');
});

test('a run sees a live signal, and an aborted caller never reaches it', async () => {
    const ctx = makeCtx(), owned = session('r1');
    let seen;
    const value = await withResultSession(ctx, owned, undefined, async (signal) => { seen = signal; return 'ok'; });
    assert.equal(value, 'ok');
    assert.equal(seen.aborted, false);
    const aborted = new AbortController();
    aborted.abort();
    let started = false;
    await assert.rejects(() => withResultSession(ctx, owned, aborted.signal, async () => { started = true; }),
        (error) => error.code === 'CANCELLED');
    assert.equal(started, false, 'a cancelled call must not start the work');
    const control = await withResultSession(ctx, owned, undefined, async () => { started = true; return 'ran'; });
    assert.equal(control, 'ran');
    assert.equal(started, true, 'the same fixture does reach the work when not cancelled');
});

test('aborting mid-run reaches the signal the work is holding', async () => {
    const ctx = makeCtx(), owned = session('m1');
    const gate = new AbortController();
    let inside;
    const running = withResultSession(ctx, owned, gate.signal, async (signal) => {
        inside = signal;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return signal.aborted;
    });
    await Promise.resolve();
    await Promise.resolve();
    gate.abort();
    assert.ok(inside, 'the work started once the deferral released');
    assert.equal(inside.aborted, true, 'the derived signal follows the caller');
    assert.equal(await running, true);
});
