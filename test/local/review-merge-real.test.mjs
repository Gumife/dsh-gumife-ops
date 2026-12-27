// The merge probe defaults to the real git runner. Every decision was already pinned with an
// injected runner, which proves the branches but not that wiring; this runs the default one
// against a real repository: a real conflict, a real clean merge, a commit that is not here,
// and the invariant the fake could never check -- the source checkout is left untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probeMerge } from '../../lib/review/merge.js';

const IDENT = ['-c', 'user.email=probe@example.invalid', '-c', 'user.name=probe'];
const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };

let usable = true;
try { execFileSync('git', ['--version'], { stdio: 'ignore', env: ENV }); }
catch { usable = false; }
const skip = usable ? false : 'git is not on PATH';

/** A real repository: base commit, a conflicting commit on main, a feature branch off base. */
function repository() {
    const dir = mkdtempSync(join(tmpdir(), 'ops-merge-real-'));
    const run = (...args) => execFileSync('git', [...IDENT, ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV });
    run('init', '-q');
    run('checkout', '-q', '-b', 'main');
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n');
    run('add', '.');
    run('commit', '-q', '-m', 'base');
    const base = run('rev-parse', 'HEAD').trim();
    run('checkout', '-q', '-b', 'feature');
    writeFileSync(join(dir, 'a.txt'), 'one\nfeature\nthree\n');
    run('commit', '-qam', 'feature');
    const feature = run('rev-parse', 'HEAD').trim();
    run('checkout', '-q', 'main');
    writeFileSync(join(dir, 'a.txt'), 'one\nmain\nthree\n');
    run('commit', '-qam', 'main');
    const main = run('rev-parse', 'HEAD').trim();
    return { dir, run, base, feature, main, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('the default runner finds a real conflict, by file name', { skip }, async () => {
    const r = repository();
    try {
        const before = r.run('rev-parse', 'HEAD').trim();
        const answer = await probeMerge(r.dir, r.main, r.feature, undefined);
        assert.equal(answer.status, 'conflicts', 'two edits to the same line are a conflict');
        assert.deepEqual(answer.files, ['a.txt']);
        assert.match(answer.tree, /^[a-f0-9]{40,64}$/);
        assert.equal(r.run('rev-parse', 'HEAD').trim(), before, 'the probe moved HEAD');
        assert.equal(r.run('status', '--porcelain').trim(), '', 'the probe touched the working tree');
    } finally { r.cleanup(); }
});

test('the default runner reports a clean merge with no files', { skip }, async () => {
    const r = repository();
    try {
        r.run('checkout', '-q', '-b', 'clean', r.base);
        writeFileSync(join(r.dir, 'a.txt'), 'ONE\ntwo\nthree\n');
        r.run('commit', '-qam', 'clean');
        const clean = r.run('rev-parse', 'HEAD').trim();
        const answer = await probeMerge(r.dir, r.base, clean, undefined);
        assert.equal(answer.status, 'clean');
        assert.deepEqual(answer.files, []);
    } finally { r.cleanup(); }
});

test('a commit this clone never saw is unknown, and no fetch is attempted', { skip }, async () => {
    const r = repository();
    try {
        const answer = await probeMerge(r.dir, r.base, 'f'.repeat(40), undefined);
        assert.equal(answer.status, 'unknown');
        assert.match(answer.reason, /not available locally/);
        assert.match(answer.reason, /no fetch was attempted/);
    } finally { r.cleanup(); }
});

test('an inherited GIT_DIR cannot reach the probe', { skip }, async () => {
    const r = repository();
    const saved = process.env.GIT_DIR;
    try {
        process.env.GIT_DIR = join(r.dir, 'does-not-exist.git');
        const answer = await probeMerge(r.dir, r.main, r.feature, undefined);
        assert.equal(answer.status, 'conflicts', 'isolatedGitEnv must drop the inherited GIT_DIR');
    } finally {
        if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved;
        r.cleanup();
    }
});
