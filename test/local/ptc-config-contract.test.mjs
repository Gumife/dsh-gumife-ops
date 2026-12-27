import assert from 'node:assert/strict';
import test from 'node:test';
import { PTC_LOADABLE_TOOLS, parsePtcConfig } from '../../lib/ptc/config.js';

test('an empty row loads the whole loadable catalog and no always-loaded names', () => {
    const config = parsePtcConfig({});
    assert.deepEqual(config.allowedTools, PTC_LOADABLE_TOOLS);
    assert.deepEqual(config.alwaysLoaded, []);
});
