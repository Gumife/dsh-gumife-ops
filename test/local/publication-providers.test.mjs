/**
 * `lib/publication/providers.js` is the layer that decides which native provider wins a capability
 * name. Its interesting decisions need a live host, but three of its contracts do not: with no
 * publication state the list is empty rather than a crash, an empty definition list still returns a
 * disposer so a caller can always discard what it asked for, and readiness for an unknown handle
 * resolves instead of hanging.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeProviderReady, nativeProviders, registerNativeProviderAtScope } from '../../lib/publication/providers.js';

const context = () => ({ root: {}, get: () => undefined });

test('nothing published yet reads as an empty list, not a crash', () => {
    assert.deepEqual(nativeProviders(context(), undefined), []);
    assert.deepEqual(nativeProviders(context(), undefined, true), []);
});

test('an empty definition list still hands back a disposer', () => {
    const dispose = registerNativeProviderAtScope(context(), undefined, [], () => { throw new Error('must not register'); });
    assert.equal(typeof dispose, 'function', 'a caller must always be able to discard what it asked for');
    assert.doesNotThrow(() => dispose());
});

test('readiness for an unknown handle resolves instead of hanging', async () => {
    const value = await nativeProviderReady({});
    assert.equal(value, undefined, 'an unknown handle is ready immediately; it is not a pending promise');
});
