/**
 * The pre-commit hook exists because two failures are cheap to prevent and expensive to undo:
 * a scratch file staged by accident, and a ledger that no longer matches the files. Both were
 * committed for real before this hook existed, and both needed a follow-up commit to repair.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK = new URL('../../.githooks/pre-commit', import.meta.url);
const git = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;

function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'ops-precommit-'));
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'test@example.invalid']);
    git(root, ['config', 'user.name', 'test']);
    git(root, ['config', 'commit.gpgsign', 'false']);
    mkdirSync(join(root, '.githooks'), { recursive: true });
    copyFileSync(HOOK, join(root, '.githooks', 'pre-commit'));
    git(root, ['config', 'core.hooksPath', '.githooks']);
    return root;
}

test('a scratch file cannot be committed, and the refusal names it', { skip: !haveGit && 'git is not on PATH' }, () => {
    const root = fixture();
    try {
        writeFileSync(join(root, '.probe-leftover.mjs'), 'export const x = 1;\n');
        git(root, ['add', '.probe-leftover.mjs']);
        const outcome = git(root, ['commit', '-m', 'should not happen']);
        assert.notEqual(outcome.status, 0, 'the commit must be refused');
        assert.match(outcome.stderr, /scratch, not source/, 'the message says what the problem is');
        assert.match(outcome.stderr, /\.probe-leftover\.mjs/, 'and names the file');
        assert.match(git(root, ['log', '--oneline']).stdout, /^$/, 'nothing reached the log');
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a log file and a dated backup are refused by the same rule', { skip: !haveGit && 'git is not on PATH' }, () => {
    const root = fixture();
    try {
        writeFileSync(join(root, 'run.log'), 'noise\n');
        writeFileSync(join(root, 'notes.md.bak-20261201'), 'old\n');
        git(root, ['add', 'run.log', 'notes.md.bak-20261201']);
        const outcome = git(root, ['commit', '-m', 'should not happen']);
        assert.notEqual(outcome.status, 0);
        assert.match(outcome.stderr, /run\.log/);
        assert.match(outcome.stderr, /notes\.md\.bak-20261201/);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an ordinary source file commits, and the hook says why the gates did not run', { skip: !haveGit && 'git is not on PATH' }, () => {
    const root = fixture();
    try {
        mkdirSync(join(root, 'lib'), { recursive: true });
        writeFileSync(join(root, 'lib', 'ok.js'), 'export const ok = true;\n');
        git(root, ['add', 'lib/ok.js']);
        const outcome = git(root, ['commit', '-m', 'fine']);
        assert.equal(outcome.status, 0, outcome.stderr);
        assert.match(outcome.stdout + outcome.stderr, /skip  ledger gates/, 'a checkout without the gates says so instead of passing quietly');
        assert.match(git(root, ['log', '--oneline']).stdout, /fine/);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the hook this repository installs is the one the tests just exercised', { skip: !haveGit && 'git is not on PATH' }, () => {
    assert.ok(existsSync(HOOK), 'the hook ships with the repository');
    const config = spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8', cwd: new URL('../../', import.meta.url) });
    if (config.status === 0) assert.equal(config.stdout.trim(), '.githooks', 'and git is pointed at it');
});
