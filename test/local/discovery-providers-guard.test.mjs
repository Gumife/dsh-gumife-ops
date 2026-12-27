/**
 * Two rules in `lib/discovery/providers.js` decide whether an externally registered capability
 * may be shown or even exists: the discoverable hook fails closed unless it returns the literal
 * `true`, and registration refuses anything that could not be authorized, searched or rendered.
 *
 * The fail-closed rule is the one worth pinning hardest. An implementation that accidentally
 * returns a Promise looks fine -- `if (await …)` would work elsewhere -- and treating that as
 * eligibility would expose a capability whose owner never said yes. The rejected answer is
 * consumed and the verdict is false.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { providerDiscoverable, registerNativeCapability } from '../../lib/discovery/providers.js';

const row = (discoverable) => ({ capability: { definition: { name: 'vendor_search' }, discoverable } });

test('only the literal true exposes an entry', () => {
    assert.equal(providerDiscoverable(row(undefined), {}), true, 'no hook means always discoverable');
    assert.equal(providerDiscoverable(row(() => true), {}), true);
    for (const value of [false, undefined, null, 0, 1, 'true', {}, []])
        assert.equal(providerDiscoverable(row(() => value), {}), false, `a ${JSON.stringify(value)} is not a yes`);
});

test('an asynchronous answer is not support, and its rejection is consumed', async () => {
    assert.equal(providerDiscoverable(row(() => Promise.resolve(true)), {}), false, 'a Promise is not the literal true');
    assert.equal(providerDiscoverable(row(() => Promise.reject(new Error('nope'))), {}), false);
    assert.equal(providerDiscoverable(row(async () => true), {}), false);
    // A handler that swallowed nothing would surface here as an unhandled rejection.
    await new Promise((resolve) => setTimeout(resolve, 20));
});

test('a hook that throws is a refusal, not a crash', () => {
    assert.equal(providerDiscoverable(row(() => { throw new Error('boom'); }), {}), false);
});

// The contract is asymmetric on purpose: execute lives on the definition, while authorize and
// search belong to the capability object. Getting this wrong only shows up as the generic
// "requires ..." refusal, so the shape is written out once here.
const valid = () => ({
    definition: {
        name: 'vendor_search', description: 'search the vendor index',
        parameters: { type: 'object' }, output: { schema: { type: 'object' }, render: () => [] },
        execute: async () => ({}),
    },
    authorize: () => true, search: 'vendor lookup',
});

const refusal = async (mutate, pattern) => {
    const capability = valid();
    mutate(capability);
    await assert.rejects(() => registerNativeCapability({}, capability), pattern);
};

test('a capability must have its own non-reserved name', async () => {
    await refusal((c) => { c.definition.name = 'ops_search'; }, /needs its own non-reserved tool name/u);
    await refusal((c) => { c.definition.name = 'run_code'; }, /needs its own non-reserved tool name/u);
    await refusal((c) => { c.definition.name = '1vendor'; }, /needs its own non-reserved tool name/u);
    await refusal((c) => { c.definition.name = 'vendor search'; }, /needs its own non-reserved tool name/u);
    await refusal((c) => { c.definition.name = 'x'.repeat(129); }, /needs its own non-reserved tool name/u);
});

test('a capability must carry everything the host will later need', async () => {
    for (const mutate of [
        (c) => { c.definition.description = '   '; },
        (c) => { delete c.definition.parameters; },
        (c) => { delete c.definition.output.schema; },
        (c) => { delete c.definition.output.render; },
        (c) => { c.definition.output.render = 'text'; },
        (c) => { delete c.definition.execute; },
        (c) => { c.authorize = {}; },
        (c) => { c.search = '  '; },
        (c) => { delete c.search; },
    ]) await refusal(mutate, /requires description, parameters, result contract, search, execute and authorize/u);
});

test('the optional hooks are typed when present', async () => {
    await refusal((c) => { c.discoverable = true; }, /discoverable must be a side-effect-free function/u);
    await refusal((c) => { c.disclosure = 'sometimes'; }, /disclosure must be resident or on-demand/u);
    await refusal((c) => { c.disclosure = 'RESIDENT'; }, /disclosure must be resident or on-demand/u);
    await refusal((c) => { c.disclosure = 'on demand'; }, /disclosure must be resident or on-demand/u);
});

test('the validation ladder runs before any host scope is consulted', async () => {
    // A ctx with no scope machinery at all: every rejection above happened without reaching it,
    // which is what makes this ladder testable without a live host.
    await assert.rejects(() => registerNativeCapability(undefined, valid()));
    await assert.rejects(() => registerNativeCapability({}, { definition: { name: 'run_code' } }));
});
