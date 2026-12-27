import assert from 'node:assert/strict';
import test from 'node:test';
import { PTC_LOADABLE_TOOLS, parsePtcConfig } from '../../lib/ptc/config.js';

test('an empty row loads the whole loadable catalog and no always-loaded names', () => {
    const config = parsePtcConfig({});
    assert.deepEqual(config.allowedTools, PTC_LOADABLE_TOOLS);
    assert.deepEqual(config.alwaysLoaded, []);
});

test('a legacy raw name is migrated before the catalog check, so an old profile still loads', () => {
    const config = parsePtcConfig({ allowedTools: ['read_many'] });
    assert.deepEqual(config.allowedTools, ['read_files'], 'the rename table runs before the supported-API check');
});

test('the index path must be exactly the path it names, and a zero budget means no budget', () => {
    assert.throws(() => parsePtcConfig({ toolIndexFile: ' tools.json' }), /toolIndexFile must be a non-empty relative path/u);
    assert.throws(() => parsePtcConfig({ toolIndexFile: 'tools.json ' }), /must be a non-empty relative path/u);
    assert.throws(() => parsePtcConfig({ toolIndexFile: 'a/../tools.json' }), /must stay under the DSH home/u);
    assert.equal(parsePtcConfig({ maxLoadedChars: 0 }).maxLoadedChars, undefined,
        'zero turns the budget off, it does not hand down a budget of zero');
    assert.equal(parsePtcConfig({ maxLoadedChars: 64 }).maxLoadedChars, 64);
});

test('the two flags that are optional in the row resolve to their documented defaults', () => {
    const config = parsePtcConfig({});
    assert.equal(config.required, false, 'absence means not required, never undefined');
    assert.equal(config.disclosurePolicy, 'on-demand', 'the legacy default is the narrow tier');
    assert.equal(parsePtcConfig({ required: true }).required, true);
});

