/**
 * The hide-official row decides which of the host's own tools disappear once this plugin publishes
 * its replacements. Three ways it can be wrong are silent: a retired row still installing hooks, an
 * empty selection installing hooks, or a name outside the reviewed set being accepted so a tool
 * vanishes that nobody looked at.
 *
 * `retired()` is what makes this cheap to observe: with `DSH_OPS_LEGACY_ROWS=1` a plain object can
 * stand in for the host, and `inject` is a counter that says whether anything was installed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveHidingConfig } from '../../lib/config.js';
import { apply } from '../../lib/official-tool-hiding.js';

function fakeRoot() {
    const calls = { inject: 0, warn: [] };
    return {
        calls,
        inject: () => { calls.inject += 1; },
        logger: { warn: (message) => calls.warn.push(String(message)), error: () => {} },
    };
}

function withLegacyRows(run) {
    const previous = process.env.DSH_OPS_LEGACY_ROWS;
    process.env.DSH_OPS_LEGACY_ROWS = '1';
    try {
        return run();
    }
    finally {
        if (previous === undefined) delete process.env.DSH_OPS_LEGACY_ROWS;
        else process.env.DSH_OPS_LEGACY_ROWS = previous;
    }
}

test('an unconfigured row selects nothing to hide', () => {
    assert.deepEqual(resolveHidingConfig({}), { replaceTools: [] });
    assert.deepEqual(resolveHidingConfig({ replaceTools: [] }), { replaceTools: [] });
});

test('only reviewed official names may be selected', () => {
    assert.throws(() => resolveHidingConfig({ replaceTools: 'read' }), /must be an array of reviewed official tool names/u);
    assert.throws(() => resolveHidingConfig({ replaceTools: ['run_code'] }), /replaceTools contains unsupported tool: "run_code"/u);
    assert.throws(() => resolveHidingConfig({ nope: 1 }), /unknown hiding key: nope/u);
});

test('a retired row installs no hooks at all, and says why once', () => {
    const root = fakeRoot();
    apply(root, { replaceTools: ['read'] });
    assert.equal(root.calls.inject, 0, 'a retired row must not touch the tool surface');
    assert.ok(root.calls.warn.some((line) => /retired/u.test(line)), 'and the operator is told which row it came from');
});

test('an empty selection installs no hooks even on a live row', () => {
    withLegacyRows(() => {
        const root = fakeRoot();
        apply(root, {});
        assert.equal(root.calls.inject, 0, 'nothing to hide means nothing to install');
    });
});

test('a reviewed selection installs the hooks exactly once', () => {
    withLegacyRows(() => {
        const root = fakeRoot();
        apply(root, { replaceTools: ['read'] });
        assert.equal(root.calls.inject, 1);
    });
});
