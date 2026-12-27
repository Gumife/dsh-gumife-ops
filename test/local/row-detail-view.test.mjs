/**
 * The detail section is what tells an operator which shell is actually running. Its inputs are a
 * Host snapshot and a translator, so it is pure enough to pin exactly -- and nothing pinned it:
 * four test files mention the module, none asserts a branch of `statusView`, `planLine` or
 * `hasStatus`. A branch that drops the wrong way here does not throw; it prints a confident
 * sentence about a deployment that is not the one running.
 *
 * The translator is an identity stub, so every expectation names the key that was chosen rather
 * than the wording a locale happens to use.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { hasStatus, planLine, statusView } from '../../lib/client/detail-view.js';
import { ROW_ID } from '../../lib/client/row-schema.js';

const t = (key, vars) => (vars === undefined ? key : `${key}${JSON.stringify(vars)}`);
const fact = (view, label) => view.facts.find((entry) => entry.label === label).value;
const snapshot = (over = {}) => ({
    platform: 'win32',
    git: [],
    powerShell: { supported: false },
    modes: [{ id: 'minimal', enabled: true, publishesBash: true }],
    ...over,
});

test('no snapshot yet says so in one line and offers no facts', () => {
    assert.deepEqual(statusView(undefined, t), { summary: 'summaryNone', facts: [], note: 'runtimeHelp' });
});

test('a rejected row shows the rejection instead of the help text', () => {
    assert.equal(statusView(undefined, t).note, 'runtimeHelp');
    assert.equal(statusView(snapshot({ configError: 'unknown section x' }), t).note, 'unknown section x');
});

test('a snapshot with no modes is missing an executor, and one with no publisher says so', () => {
    assert.equal(statusView(snapshot({ modes: [] }), t).summary, 'summaryMissing');
    const nonePublishing = snapshot({ modes: [{ id: 'minimal', enabled: true, publishesBash: false }] });
    assert.equal(statusView(nonePublishing, t).summary, 'summaryNoShell',
        'a mounted mode that publishes no shell is a different complaint from nothing mounted');
});

test('modes that disagree have no uniform answer, so each one is listed', () => {
    const mixed = snapshot({ modes: [
        { id: 'minimal', enabled: true, publishesBash: true, engine: 'niubash' },
        { id: 'standard', enabled: true, publishesBash: true, engine: 'other' },
    ] });
    const view = statusView(mixed, t);
    assert.equal(view.summary, 'summaryMixed');
    assert.equal(fact(view, 'statusExecutor'), 'minimal=engineNiubash, standard=statusNone');
    assert.equal(fact(view, 'statusBashPath'), 'statusNone');
});

test('a uniform executor is rendered with its source, and an unavailable one is missing', () => {
    const bundled = snapshot({ bash: { available: true, engine: 'niubash', source: 'bundled', file: 'C:/p/niu.exe' } });
    const view = statusView(bundled, t);
    assert.equal(view.summary, 'summaryNiubashBundled');
    assert.equal(fact(view, 'statusExecutor'), 'engineNiubash（sourceBundled）');
    assert.equal(fact(view, 'statusBashPath'), 'C:/p/niu.exe');
    const provisioned = snapshot({ bash: { available: true, engine: 'niubash', source: 'provisioned' } });
    assert.equal(statusView(provisioned, t).summary, 'summaryNiubashProvisioned');
    const configured = snapshot({ bash: { available: true, engine: 'niubash', source: 'config' } });
    assert.equal(statusView(configured, t).summary, 'summaryNiubashConfigured');
    const git = snapshot({ bash: { available: true, engine: 'msys', source: 'config' } });
    assert.equal(statusView(git, t).summary, 'summaryGitConfigured');
    const system = snapshot({ bash: { available: true, engine: 'msys', source: 'path' } });
    assert.equal(statusView(system, t).summary, 'summaryGitSystem');
    const gone = snapshot({ bash: { available: false, engine: 'niubash', source: 'bundled' } });
    assert.equal(statusView(gone, t).summary, 'summaryMissing', 'an unavailable executor is missing, not described');
});

test('the fact list names git and PowerShell readiness the same way every time', () => {
    const empty = statusView(snapshot(), t);
    assert.equal(fact(empty, 'statusGit'), 'statusNone');
    assert.equal(fact(empty, 'statusPwsh'), 'statusNone', 'unsupported and unexplained falls back to none');
    const plain = statusView(snapshot({ git: ['C:/git/bin/bash.exe'], powerShell: { supported: true } }), t);
    assert.equal(fact(plain, 'statusGit'), 'C:/git/bin/bash.exe');
    assert.equal(fact(plain, 'statusPwsh'), 'statusPwshReady', 'no version means no parenthesis');
    const versioned = statusView(snapshot({ powerShell: { supported: true, version: '7.4.1' } }), t);
    assert.equal(fact(versioned, 'statusPwsh'), 'statusPwshReady（7.4.1）');
    const unsupported = statusView(snapshot({ powerShell: { supported: false, unavailable: 'no pwsh7' } }), t);
    assert.equal(fact(unsupported, 'statusPwsh'), 'no pwsh7');
});

test('plan lines this page understands are translated with their own values', () => {
    assert.equal(planLine('Download https://x/a.tar.gz', t), 'planDownload{"url":"https://x/a.tar.gz"}');
    assert.equal(planLine('Version: 3.2.1; bytes: 4096; SHA-256: abc123', t),
        'planVersion{"version":"3.2.1","bytes":"4096","sha":"abc123"}');
    assert.equal(planLine('Install into /opt/dsh', t), 'planInstallInto{"directory":"/opt/dsh"}');
    assert.equal(planLine('The pinned archive and executable are verified against the manifest', t), 'planVerified');
    assert.equal(planLine('Stop running Bash jobs before removal', t), 'planStopJobs');
});

test('a plan line this page cannot parse is kept verbatim', () => {
    assert.equal(planLine('Something the Host added later', t), 'Something the Host added later',
        'an unknown line must survive, not be replaced by a blank');
    assert.equal(planLine('Version: 3.2.1; bytes: 4096', t), 'Version: 3.2.1; bytes: 4096',
        'a half-matching line is not a version line');
});

test('only this plugin own pages get a status section', () => {
    assert.equal(hasStatus({ kind: 'item', pkg: { name: 'dsh-gumife-ops' } }), false, 'items never do');
    assert.equal(hasStatus({ kind: 'bundle', pkg: { name: 'someone-else' } }), false,
        'the slot is mounted for every page, so the package decides');
    assert.equal(hasStatus({ kind: 'bundle', pkg: { name: 'dsh-gumife-ops' } }), true);
    assert.equal(hasStatus({ kind: 'row', pkg: { name: 'dsh-gumife-ops' }, row: { rowId: ROW_ID } }), true);
    assert.equal(hasStatus({ kind: 'row', pkg: { name: 'dsh-gumife-ops' }, row: { rowId: 'other' } }), false);
});
