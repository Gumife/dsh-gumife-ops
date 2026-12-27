/**
 * `resolveIntegrationConfig` is where a preset row becomes a mounted behaviour: 31 keys, four
 * profiles of defaults, and a set of cross-field rules that exist because the combination is not
 * merely useless but wrong (a PTC row without files, a Native row hiding pwsh it never publishes).
 *
 * The existing tests pin `persistentShell` passthrough and the disclosure plan; none of them pin
 * these rules, and every one of them fails as a silent wrong default rather than an error.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveIntegrationConfig } from '../../lib/consumer/options.js';
import { NATIVE_FILE_TOOLS } from '../../lib/capabilities/registry.js';

const refuse = (raw, pattern, label) => assert.throws(() => resolveIntegrationConfig(raw), pattern, label);

test('an unknown key is named instead of ignored', () => {
    refuse({ preset: 'demo', profle: 'native' }, /unknown integration key: profle/u);
    refuse({ preset: 'demo', file: true }, /unknown integration key: file/u);
});

test('the preset id is checked before anything is resolved', () => {
    refuse({}, /preset must be a nonempty preset id/u);
    refuse({ preset: '' }, /preset must be a nonempty preset id/u);
    refuse({ preset: 'has space' }, /preset must be a nonempty preset id/u);
    refuse({ preset: '-leading' }, /preset must be a nonempty preset id/u);
    refuse({ preset: 'a'.repeat(129) }, /preset must be a nonempty preset id/u);
    refuse([], /integration config must be an object/u);
    assert.equal(resolveIntegrationConfig({ preset: 'a'.repeat(128) }).preset, 'a'.repeat(128));
});

test('each profile supplies its own defaults, and native is the one that applies', () => {
    const native = resolveIntegrationConfig({ preset: 'demo' });
    assert.deepEqual([native.files, native.shell, native.presentation, native.discovery], [true, false, 'native', true],
        'a row that names no profile gets the Native face');
    const shell = resolveIntegrationConfig({ preset: 'demo', profile: 'shell' });
    assert.deepEqual([shell.files, shell.shell, shell.discovery], [false, true, false]);
    const discovery = resolveIntegrationConfig({ preset: 'demo', profile: 'discovery' });
    assert.deepEqual([discovery.files, discovery.shell, discovery.discovery], [false, false, true]);
    const ptc = resolveIntegrationConfig({ preset: 'demo', profile: 'ptc' });
    assert.deepEqual([ptc.presentation, ptc.discovery], ['ptc', true]);
    refuse({ preset: 'demo', profile: 'nope' }, /profile must be native, ptc, discovery or shell/u);
});

test('an explicit boolean overrides the profile, and a non-boolean is refused', () => {
    const row = resolveIntegrationConfig({ preset: 'demo', files: false, shell: true, residentTools: false, enabled: false });
    assert.deepEqual([row.files, row.shell, row.residentTools, row.enabled], [false, true, false, false]);
    refuse({ preset: 'demo', files: 'yes' }, /files must be boolean/u);
    refuse({ preset: 'demo', shell: 1 }, /shell must be boolean/u);
    refuse({ preset: 'demo', discovery: 'on' }, /discovery must be boolean/u);
    refuse({ preset: 'demo', replaceOfficial: 'yes' }, /replaceOfficial must be boolean/u);
});

test('hiding pwsh without publishing a shell is retained as intent, not as truth', () => {
    assert.equal(resolveIntegrationConfig({ preset: 'demo', hidePwsh: true }).hidePwsh, false);
    assert.equal(resolveIntegrationConfig({ preset: 'demo', hidePwsh: true, shell: true }).hidePwsh, true);
});

test('the resident list is validated, migrated and deduplicated', () => {
    const defaults = resolveIntegrationConfig({ preset: 'demo' });
    assert.ok(defaults.residentNames.length > 0);
    assert.ok(defaults.residentNames.every(name => NATIVE_FILE_TOOLS.includes(name)),
        'every default resident name is a capability this package publishes');
    const deduped = resolveIntegrationConfig({ preset: 'demo', residentNames: ['read_files', 'read_files'] });
    assert.deepEqual(deduped.residentNames, ['read_files']);
    refuse({ preset: 'demo', residentNames: 'read_files' }, /residentNames must be an array/u);
    refuse({ preset: 'demo', residentNames: [1] }, /residentNames must be an array/u);
    refuse({ preset: 'demo', residentNames: ['not_a_tool'] }, /residentNames contains an unavailable/u);
});

test('a PTC row cannot keep options that only the Native face uses', () => {
    refuse({ preset: 'demo', presentation: 'ptc', residentNames: ['read_files'] }, /residentNames applies to Native presentation/u);
    refuse({ preset: 'demo', presentation: 'ptc', denyCredentialReads: true }, /denyCredentialReads is a Native file option/u);
    refuse({ preset: 'demo', presentation: 'ptc', extraGuidance: 'x' }, /extraGuidance currently applies to Native/u);
    refuse({ preset: 'demo', presentation: 'ptc', files: false }, /PTC requires files: true/u);
    refuse({ preset: 'demo', presentation: 'ptc', externalTools: ['foo'] }, /cannot be exposed as typed PTC APIs/u);
});

test('the disclosure tier is a PTC-only option', () => {
    refuse({ preset: 'demo', disclosurePolicy: 'full' }, /disclosurePolicy applies to PTC presentation rows only/u);
    assert.ok(resolveIntegrationConfig({ preset: 'demo', presentation: 'ptc', disclosurePolicy: 'full' }).ptc);
});

test('PTC always-loaded APIs have to be allowed ones', () => {
    refuse({ preset: 'demo', presentation: 'ptc', allowedTools: ['read_files'], alwaysLoaded: ['grep'] },
        /alwaysLoaded must be in allowedTools/u);
});

test('an external tool name is refused when it is reserved or malformed', () => {
    refuse({ preset: 'demo', externalTools: ['ops_thing'] }, /non-reserved external tool names/u);
    refuse({ preset: 'demo', externalTools: ['run_code'] }, /non-reserved external tool names/u);
    refuse({ preset: 'demo', externalTools: ['1bad'] }, /non-reserved external tool names/u);
    refuse({ preset: 'demo', externalTools: ['has space'] }, /non-reserved external tool names/u);
    const deduped = resolveIntegrationConfig({ preset: 'demo', externalTools: ['foo', 'foo'] });
    assert.deepEqual(deduped.externalTools, ['foo']);
});

test('an always-loaded external tool must be allowed and not disabled', () => {
    refuse({ preset: 'demo', externalAlwaysLoaded: ['foo'] }, /externalAlwaysLoaded must be allowed and not disabled/u);
    refuse({ preset: 'demo', externalTools: ['foo'], externalAlwaysLoaded: ['bar'] },
        /externalAlwaysLoaded must be allowed and not disabled/u);
    refuse({ preset: 'demo', externalTools: ['foo'], externalAlwaysLoaded: ['foo'], externalDisabled: ['foo'] },
        /externalAlwaysLoaded must be allowed and not disabled/u);
    const ok = resolveIntegrationConfig({ preset: 'demo', externalTools: ['foo', 'bar'], externalAlwaysLoaded: ['foo'] });
    assert.deepEqual([ok.externalTools, ok.externalAlwaysLoaded], [['foo', 'bar'], ['foo']]);
});

test('a row that publishes no discovery gets an empty allowlist, not undefined', () => {
    assert.deepEqual(resolveIntegrationConfig({ preset: 'demo', discovery: false }).native.allowedTools, []);
    assert.deepEqual(resolveIntegrationConfig({ preset: 'demo', profile: 'shell' }).native.allowedTools, []);
});

test('the resolved row keeps core options beside its faces', () => {
    const row = resolveIntegrationConfig({ preset: 'demo', bashPath: '/bin/bash', required: true });
    assert.equal(row.core.bashPath, '/bin/bash');
    assert.equal(row.core.required, true);
    assert.equal(typeof row.native, 'object');
    assert.equal(typeof row.ptc, 'object');
});
