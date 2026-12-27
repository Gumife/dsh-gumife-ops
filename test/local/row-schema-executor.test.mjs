/**
 * Saving the bash path is the one place where this page can silently take a setting away from
 * the operator: an unused switch that reads as `false` gets written as an explicit value, and a
 * rung the operator chose again gets pinned to one provisioned copy. Three functions decide that
 * -- `bundleGates`, `executorDiffers`, `executorOps` -- and `grep`ing test/ for them returned
 * nothing. The rules they encode are pinned here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { EXECUTOR_FALLBACK } from '../../lib/local/profile.js';
import { bundleGates, executorDiffers, executorOps, EXECUTOR_SECTIONS } from '../../lib/client/row-schema.js';

const GIT = 'C:/msys64/usr/bin/bash.exe';
const OTHER = 'C:/other/bash.exe';
const NIU = 'C:/cache/runtime/win32-x64/niubash/niu.exe';

test('a switch is only off when it says false, not when it says something falsy', () => {
    assert.deepEqual(bundleGates({}), { bash: true, hidePwsh: true, hideOfficialTools: true, dynamicTools: true });
    const explicit = bundleGates({ 'global.bash': false, 'global.hidePwsh': 0, 'global.hideOfficialTools': 'false', 'global.dynamicTools': null });
    assert.equal(explicit.bash, false, 'explicit false is the one way to turn a switch off');
    assert.equal(explicit.hidePwsh, true, '0 is not false');
    assert.equal(explicit.hideOfficialTools, true, 'the string "false" is not false');
    assert.equal(explicit.dynamicTools, true, 'null is not false');
});

test('a retired mode owns no bashPath, so no save can write one', () => {
    assert.deepEqual([...EXECUTOR_SECTIONS], ['minimal', 'standard', 'ptc', 'cordis']);
    assert.ok(!EXECUTOR_SECTIONS.includes('ops-ptc'),
        'ops-ptc is retired in this fork; a writer that still names it would resurrect a section nothing reads');
});

test('an untouched default rung does not differ from itself', () => {
    assert.equal(executorDiffers({ engine: EXECUTOR_FALLBACK, path: '' }, {}), false);
    assert.equal(executorDiffers({ engine: 'git', path: GIT }, {}), true, 'choosing an explicit path on the default rung is a change');
});

test('a saved git path differs only when the path really changed', () => {
    const raw = { minimal: { bashPath: GIT }, 'ops-ptc': { bashPath: GIT } };
    assert.equal(executorDiffers({ engine: 'git', path: `  ${GIT}  ` }, raw), false, 'padding is not a different path');
    assert.equal(executorDiffers({ engine: 'git', path: OTHER }, raw), true);
    assert.equal(executorDiffers({ engine: 'niubash', path: '' }, raw), true, 'another rung is always a change');
});

test('choosing the niubash rung again clears rather than pins it', () => {
    const raw = { minimal: { bashPath: NIU }, standard: { bashPath: NIU } };
    assert.equal(executorDiffers({ engine: 'niubash', path: NIU }, raw), false,
        'the same rung, so nothing to write');
    assert.equal(executorDiffers({ engine: 'niubash', path: OTHER }, raw), false,
        'the path is ignored on this rung: one provisioned copy is not pinned');
    assert.equal(executorDiffers({ engine: 'git', path: GIT }, raw), true);
});

test('modes that disagree are mixed, and every choice differs from mixed', () => {
    const raw = { minimal: { bashPath: GIT }, ptc: { bashPath: OTHER } };
    assert.equal(executorDiffers({ engine: 'git', path: GIT }, raw), true);
    assert.equal(executorDiffers({ engine: 'git', path: OTHER }, raw), true);
    assert.equal(executorDiffers({ engine: EXECUTOR_FALLBACK, path: '' }, raw), true);
});

test('clearing unsets exactly the paths that were saved, modes before presets', () => {
    const raw = {
        minimal: { bashPath: GIT },
        ptc: { bashPath: ` ${OTHER} ` },
        presets: { mine: { bashPath: GIT }, untouched: { files: true } },
    };
    assert.deepEqual(executorOps(raw, { clear: true }), [
        { op: 'unset', path: ['minimal', 'bashPath'] },
        { op: 'unset', path: ['ptc', 'bashPath'] },
        { op: 'unset', path: ['presets', 'mine', 'bashPath'] },
    ]);
    assert.deepEqual(executorOps({}, { clear: true }), [], 'nothing saved, nothing to clear');
});

test('a clear without a saved path is not an operation at all', () => {
    assert.deepEqual(executorOps({ minimal: {} }, {}), []);
    assert.deepEqual(executorOps({ minimal: { bashPath: '' } }, {}), [], 'an empty string is not a saved path');
});

test('a chosen file is written to every section that does not already name it', () => {
    assert.deepEqual(executorOps({}, { file: GIT }), EXECUTOR_SECTIONS.map((section) => ({ op: 'set', path: [section, 'bashPath'], value: GIT })));
    assert.deepEqual(executorOps({ minimal: { bashPath: GIT }, standard: { bashPath: OTHER } }, { file: GIT }),
        [{ op: 'set', path: ['standard', 'bashPath'], value: GIT }, ...EXECUTOR_SECTIONS.slice(2).map((section) => ({ op: 'set', path: [section, 'bashPath'], value: GIT }))],
        'the section that already names it is left alone');
});

test('a custom preset is only rewritten when it had opted into a path', () => {
    const raw = { presets: { mine: { bashPath: OTHER }, plain: { files: true }, stale: { options: { bashPath: GIT } } } };
    const ops = executorOps(raw, { file: GIT });
    const presetOps = ops.filter((operation) => operation.path[0] === 'presets');
    assert.deepEqual(presetOps, [
        { op: 'set', path: ['presets', 'mine', 'bashPath'], value: GIT },
    ], 'a preset that never carried a path keeps following detection, and one that already names the file is untouched');
    assert.deepEqual(executorOps({ presets: { stale: { options: { bashPath: OTHER } } } }, { file: GIT }).filter((operation) => operation.path[0] === 'presets'),
        [{ op: 'set', path: ['presets', 'stale', 'bashPath'], value: GIT }],
        'the older nested shape is read the same way');
});
