/**
 * The capture directory is named after a session id and lives under the workspace, and this
 * module is the only place that decides both. Nothing here had a test: a traversal id, a
 * relative cwd or a run inside the harness home would put files where they do not belong.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { safeSessionId, panelPaths, resolvePanelConfig } from '../../lib/panel/config.js';

test('a session id is a file name only when it cannot leave the directory', () => {
    assert.equal(safeSessionId('session-9f4a'), 'session-9f4a');
    assert.equal(safeSessionId('a.b-c_d'), 'a.b-c_d');
    assert.equal(safeSessionId('x'.repeat(128)), 'x'.repeat(128), '128 characters is the ceiling');
    for (const bad of ['../evil', '../../etc/passwd', '/abs', 'C:\\x', 'a/b', '', '.hidden', '-lead', 'x'.repeat(129), null, 42, undefined])
        assert.equal(safeSessionId(bad), undefined, JSON.stringify(bad));
});

test('panel paths stay under the workspace, even for a rejected id', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'panel-paths-'));
    try {
        const paths = panelPaths(root, 'session-1');
        assert.ok(paths, 'an absolute workspace and a safe id are enough');
        assert.equal(paths.dir, path.join(root, '.dsh-ops', 'panel'));
        assert.equal(paths.data, path.join(root, '.dsh-ops', 'panel', 'session-1.json'));
        assert.equal(paths.wal, path.join(root, '.dsh-ops', 'panel', 'session-1.ndjson'));
        assert.equal(paths.html, path.join(root, '.dsh-ops', 'panel', 'panel.html'));
        assert.equal(panelPaths(root, '../escape'), undefined, 'a traversal id captures nothing');
        assert.equal(panelPaths('relative/root', 'session-1'), undefined, 'a relative workspace is refused');
        assert.equal(panelPaths('', 'session-1'), undefined);
        assert.equal(panelPaths(path.join(root, '..'), 'session-1').dir.startsWith(path.resolve(path.join(root, '..'))), true, 'the resolved workspace is what counts');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a session running inside the harness home is not captured', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'panel-home-'));
    try {
        assert.equal(panelPaths(home, 'session-1', { env: { DSH_HOME: home } }), undefined, 'the capture never writes into DSH home');
        const nested = path.join(home, 'sessions', 'one');
        assert.equal(panelPaths(nested, 'session-1', { env: { DSH_HOME: home } }), undefined, 'nor into a directory below it');
        assert.ok(panelPaths(home, 'session-1', { env: { DSH_HOME: path.join(home, 'other') } }), 'a different home leaves the workspace free');
    }
    finally { rmSync(home, { recursive: true, force: true }); }
});

test('the capture config defaults are applied and out-of-range values fail loud', () => {
    const defaults = resolvePanelConfig();
    assert.deepEqual({ ...defaults }, { capture: true, textLimit: 2_000, maxSessionBytes: 8 * 1024 * 1024 });
    assert.equal(resolvePanelConfig({ capture: false }).capture, false);
    assert.throws(() => resolvePanelConfig({ textLimit: 63 }), /textLimit must be an integer/);
    assert.throws(() => resolvePanelConfig({ textLimit: 2.5 }), /textLimit must be an integer/);
    assert.throws(() => resolvePanelConfig({ maxSessionBytes: 1024 }), /maxSessionBytes must be an integer/);
    assert.throws(() => resolvePanelConfig({ nope: 1 }), /unknown key/);
    assert.throws(() => resolvePanelConfig([]), /config must be an object/);
});
