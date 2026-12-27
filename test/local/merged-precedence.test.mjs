/**
 * `lib/settings/merged.js` decides which of two values wins: the one the row carries or the one
 * the table ships. Fourteen test files mention this module, but no mutant ever broke it, so none
 * of those assertions had been shown able to fail. These pin the decisions themselves -- the
 * default table, the switch types, the resolved-slice refusal, the worker budget edges, and the
 * retired section that must be tolerated exactly once and then dropped.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveMergedConfig } from '../../lib/settings/merged.js';
import { MAX_WORKER_TIMEOUT_MS } from '../../lib/execution/protocol.js';

test('an explicit false wins over the default, and null means the default', () => {
    assert.equal(resolveMergedConfig({ minimal: { enabled: false } }).minimal.enabled, false);
    assert.equal(resolveMergedConfig({ minimal: { enabled: true } }).minimal.enabled, true);
    assert.equal(resolveMergedConfig({ minimal: { enabled: null } }).minimal.enabled, true,
        'null is "unset", not "off": the table decides');
    assert.equal(resolveMergedConfig({ 'download-guard': {} })['download-guard'].enabled, false,
        'a feature whose default is off stays off when the section is merely present');
});

test('a non-boolean enabled is refused by name', () => {
    assert.throws(() => resolveMergedConfig({ minimal: { enabled: 'yes' } }), /minimal\.enabled must be boolean/u);
    assert.throws(() => resolveMergedConfig({ panel: { enabled: 1 } }), /panel\.enabled must be boolean/u);
});

test('the resolved slice is refused instead of read back', () => {
    assert.throws(() => resolveMergedConfig({ minimal: { enabled: true, config: {}, raw: {} } }),
        /minimal was given its resolved slice; write the section's own keys instead/u,
        'a row saved from a resolved object loses every knob, so the read-back must be loud');
});

test('an absent global switch takes its default', () => {
    const config = resolveMergedConfig({});
    for (const key of ['bash', 'hidePwsh', 'hideOfficialTools', 'dynamicTools', 'forceDefaultOpsPtc'])
        assert.equal(config.global[key], true, key);
    assert.equal(config.global.toolCallTimeoutMs, undefined, 'the mode keeps its own budget until one is set');
    assert.equal(resolveMergedConfig({ global: { bash: false } }).global.bash, false);
});

test('a non-positive worker budget is refused', () => {
    assert.throws(() => resolveMergedConfig({ global: { toolCallTimeoutMs: 0 } }), /must be a positive finite number/u);
    assert.throws(() => resolveMergedConfig({ global: { toolCallTimeoutMs: -1 } }), /must be a positive finite number/u);
    assert.throws(() => resolveMergedConfig({ global: { toolCallTimeoutMs: Number.POSITIVE_INFINITY } }),
        /must be a positive finite number/u);
});

test('the ceiling itself is accepted and one millisecond more is not', () => {
    assert.equal(resolveMergedConfig({ global: { toolCallTimeoutMs: MAX_WORKER_TIMEOUT_MS } }).global.toolCallTimeoutMs,
        MAX_WORKER_TIMEOUT_MS, 'the documented maximum is inclusive');
    assert.throws(() => resolveMergedConfig({ global: { toolCallTimeoutMs: MAX_WORKER_TIMEOUT_MS + 1 } }),
        /must be a positive finite number/u);
});

test('a retired section is tolerated and then dropped', () => {
    const config = resolveMergedConfig({ 'ops-ptc': { enabled: false } });
    assert.equal(Object.hasOwn(config, 'ops-ptc'), false, 'the section is not part of the resolved row');
    assert.throws(() => resolveMergedConfig({ nope: {} }), /unknown section "nope"/u,
        'a name that is merely misspelled must still be loud');
    assert.throws(() => resolveMergedConfig({ 'ops-ptc': { enabled: 'nope' } }), /ops-ptc\.enabled must be boolean/u,
        'tolerating the name does not tolerate the body');
});
