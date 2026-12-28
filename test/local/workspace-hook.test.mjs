// verify.ps1 asserted this and the assertion had never been seen to fail. The decision now
// lives here, so a temp repository can show each way it goes wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOOKS_PATH, checkHookInstalled } from '../../scripts/check-hook-installed.mjs';

/** A real repository: git is the thing being asked, so a fake answer would test nothing. */
function repo() {
    const dir = mkdtempSync(join(tmpdir(), 'ops-hook-'));
    execFileSync('git', ['init', '-q', dir], { stdio: 'ignore' });
    return dir;
}

function installHook(dir) {
    mkdirSync(join(dir, '.githooks'), { recursive: true });
    writeFileSync(join(dir, '.githooks', 'pre-push'), '#!/bin/sh\nexit 0\n');
}

test('an installed hook with the configured path is accepted', () => {
    const dir = repo();
    try {
        installHook(dir);
        execFileSync('git', ['-C', dir, 'config', 'core.hooksPath', HOOKS_PATH], { stdio: 'ignore' });
        assert.deepEqual(checkHookInstalled(dir), { ok: true });
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a missing hook file is named with its path', () => {
    const dir = repo();
    try {
        execFileSync('git', ['-C', dir, 'config', 'core.hooksPath', HOOKS_PATH], { stdio: 'ignore' });
        const out = checkHookInstalled(dir);
        assert.equal(out.ok, false);
        assert.match(out.message, /pre-push hook is missing: /);
        assert.ok(out.message.includes(join('.githooks', 'pre-push')), out.message);
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a hook that git will not look at is inert, and the answer says which value it found', () => {
    const dir = repo();
    try {
        installHook(dir);
        execFileSync('git', ['-C', dir, 'config', 'core.hooksPath', 'hooks'], { stdio: 'ignore' });
        const out = checkHookInstalled(dir);
        assert.equal(out.ok, false);
        assert.equal(out.message.includes("core.hooksPath is 'hooks', not '.githooks'"), true, out.message);
        assert.match(out.message, /inert/);
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an unset hooks path is inert too, and reads as empty rather than as absent', () => {
    const dir = repo();
    try {
        installHook(dir);
        const out = checkHookInstalled(dir);
        assert.equal(out.ok, false);
        assert.equal(out.message.includes("core.hooksPath is '', not '.githooks'"), true, out.message);
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
});
// verify.ps1 has always required the hook to be a file (-PathType Leaf) while this copy only
// asked whether the path existed: a directory named pre-push satisfied one and not the other, so
// the same machine answered differently depending on whether node was on PATH (2026-12-28).
test('a directory at the hook path is not an installed hook', () => {
    const dir = repo();
    try {
        mkdirSync(join(dir, '.githooks', 'pre-push'), { recursive: true });
        execFileSync('git', ['-C', dir, 'config', 'core.hooksPath', HOOKS_PATH], { stdio: 'ignore' });
        const out = checkHookInstalled(dir);
        assert.equal(out.ok, false, 'git never runs a directory as a hook');
        assert.match(out.message, /pre-push hook is missing: /u);
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
});
