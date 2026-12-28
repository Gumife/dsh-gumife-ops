// `scripts/suite-temp.mjs` decides where scratch work goes: the system temp when it accepts a new
// directory, and a directory this checkout owns when the sandbox refuses it. The refusal branch is
// the whole point of the file, and it used to be untestable because the probe was hardcoded.
import assert from 'node:assert/strict';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { resolveWorkRoot } from '../../scripts/suite-temp.mjs';

/** A run with everything but the branch under test stubbed. */
function run({ probe = () => { }, realpath = (dir) => '/resolved/' + dir, fallback = '/fallback', prepare = () => { }, env = {}, warn = () => { } } = {}) {
    const calls = { prepared: [], warned: [] };
    const root = resolveWorkRoot({
        probe,
        realpath,
        fallback,
        prepare: (dir) => { calls.prepared.push(dir); prepare(dir); },
        env,
        warn: (message) => { calls.warned.push(message); warn(message); },
    });
    return { root, calls, env };
}

test('a writable temp yields the resolved spelling, not the configured one', () => {
    const { root } = run({ realpath: () => '/long/spelling' });
    assert.equal(root, '/long/spelling', 'the 8.3 spelling would differ from what call sites compare');
});

test('both TEMP and TMP point at the answer, because a child inherits both', () => {
    const { root, env } = run({ realpath: () => '/long/spelling' });
    assert.equal(env.TEMP, root);
    assert.equal(env.TMP, root);
});

test('a writable temp needs no fallback and says nothing', () => {
    const { calls } = run();
    assert.deepEqual(calls.prepared, [], 'the fallback directory is not created when it is not needed');
    assert.deepEqual(calls.warned, []);
});

// The branch this file exists for: a sandbox that refuses mkdtemp used to turn every suite into
// an EPERM that read like a plugin defect.
test('a refused temp falls back to the directory this checkout owns', () => {
    const { root } = run({ probe: () => { throw new Error('EPERM'); }, fallback: '/checkout/tmp' });
    assert.equal(root, '/checkout/tmp');
});

test('the fallback is created before it is handed out', () => {
    const { calls } = run({ probe: () => { throw new Error('EPERM'); }, fallback: '/checkout/tmp' });
    assert.deepEqual(calls.prepared, ['/checkout/tmp']);
});

test('the refusal is reported with the directory that replaced the system temp', () => {
    const { calls } = run({ probe: () => { throw new Error('EPERM'); }, fallback: '/checkout/tmp' });
    assert.equal(calls.warned.length, 1);
    assert.match(calls.warned[0], /not writable/u);
    assert.equal(calls.warned[0].includes('/checkout/tmp'), true, calls.warned[0]);
});

test('the fallback is exported to children too, or they hit the same EPERM', () => {
    const { root, env } = run({ probe: () => { throw new Error('EPERM'); }, fallback: '/checkout/tmp' });
    assert.equal(env.TEMP, '/checkout/tmp');
    assert.equal(env.TMP, '/checkout/tmp');
    assert.equal(root, '/checkout/tmp');
});

test('the real probe accepts the temp directory this machine actually has', () => {
    const env = {};
    const root = resolveWorkRoot({ env, warn: () => { } });
    assert.equal(typeof root, 'string');
    assert.ok(root.length > 0);
    assert.equal(env.TEMP, root);
});
