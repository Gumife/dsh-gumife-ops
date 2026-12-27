/**
 * Three decisions in `lib/shells/manager.js` that no environment can be blamed for:
 *
 * - removal defaults to a preview. The receipt test pins the two explicit modes (`dryRun`,
 *   `yes`) but not the absent one, and 'I asked for nothing' must never delete a payload.
 * - the whole plan is validated before the first deletion, so a store reached through a link
 *   refuses the run instead of deleting the copies it already passed.
 * - the operator's explicit path is refused for its own reason: empty means "use the
 *   default", relative means "not absolute", absolute-but-missing means "does not exist".
 *   Collapsing those three into one message costs the operator the only hint that matters.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bashEngine, gitBashCandidates, removeManagedBash, selectBashRuntime } from '../../lib/shells/manager.js';

function home() {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ops-shell-manager-'));
    return { root, env: { DSH_HOME: root } };
}

function ownedCopy(root, version = '1.0.0') {
    const directory = path.join(root, 'dsh-ops', 'shells', 'bash', version);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, '.provisioned.json'), JSON.stringify({
        schemaVersion: 1, name: 'bash', version, sha256: 'c'.repeat(64),
    }));
    return directory;
}

test('a removal nobody confirmed is a preview, and the payload stays', () => {
    const { root, env } = home();
    try {
        const directory = ownedCopy(root);
        const result = removeManagedBash({ env });
        assert.equal(result.action, 'preview');
        assert.deepEqual(result.versions.map((entry) => entry.directory), [directory]);
        assert.ok(existsSync(directory), 'no flag means no deletion');
        const confirmedPreview = removeManagedBash({ env, yes: true, dryRun: true });
        assert.equal(confirmedPreview.action, 'preview', 'the dry run outranks the confirmation');
        assert.ok(existsSync(directory), 'and still deletes nothing');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a store reached through a link refuses the whole run before the first deletion', (t) => {
    const { root, env } = home();
    const elsewhere = mkdtempSync(path.join(os.tmpdir(), 'ops-shell-target-'));
    try {
        const target = path.join(elsewhere, 'bash', '1.0.0');
        mkdirSync(target, { recursive: true });
        writeFileSync(path.join(target, '.provisioned.json'), JSON.stringify({
            schemaVersion: 1, name: 'bash', version: '1.0.0', sha256: 'd'.repeat(64),
        }));
        mkdirSync(path.join(root, 'dsh-ops', 'shells'), { recursive: true });
        try {
            symlinkSync(path.join(elsewhere, 'bash'), path.join(root, 'dsh-ops', 'shells', 'bash'), 'junction');
        }
        catch {
            t.skip('this filesystem cannot create a link');
            return;
        }
        assert.throws(() => removeManagedBash({ env, yes: true }), /must not traverse links/u);
        assert.ok(existsSync(target), 'the copy behind the link was never touched');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(elsewhere, { recursive: true, force: true });
    }
});

test('an empty path means the default, not a bad path', () => {
    const empty = () => selectBashRuntime('git', { platform: 'linux', path: '   ' });
    assert.throws(empty, /No Git Bash installation found/u, 'blank falls through to the candidate list');
    assert.throws(() => selectBashRuntime('git', { platform: 'linux' }), /No Git Bash installation found/u);
});

test('a relative path and a missing absolute path are told apart', () => {
    assert.throws(() => selectBashRuntime('git', { platform: 'linux', path: 'bin/bash.exe' }),
        /must be absolute/u);
    const missing = path.join(os.tmpdir(), 'definitely-not-here', 'bash.exe');
    assert.throws(() => selectBashRuntime('git', { platform: 'linux', path: missing }),
        /does not exist/u);
});

test('only win32 has candidates, and the ladder does not invent one', () => {
    assert.deepEqual(gitBashCandidates({ platform: 'darwin', env: { PATH: '/usr/local/bin' } }), []);
    assert.deepEqual(gitBashCandidates({ platform: 'linux', env: { Path: '/opt/git/bin' } }), []);
});

test('no executable means no engine, and a niu payload is named as one', () => {
    assert.equal(bashEngine(undefined), 'none');
    assert.equal(bashEngine(path.join(os.tmpdir(), 'git', 'usr', 'bin', 'bash.exe')), 'msys');
    assert.equal(bashEngine(path.join(os.tmpdir(), 'niubash', 'NIU.EXE')), 'niubash', 'the payload name is case-insensitive');
});
