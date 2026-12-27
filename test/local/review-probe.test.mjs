// The review CLI is opt-in, and nothing ran it: 226 lines of lib/review/ were never executed by
// the suite. probeMerge takes its runner as an argument, so every branch below is decided
// without a real git run -- a merge probe that shells out is exactly the thing worth pinning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isolatedGitEnv } from '../../lib/review/process.js';
import { probeMerge } from '../../lib/review/merge.js';

const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const TREE = 'c'.repeat(40);

/** A runner that answers from a table and records what it was asked. */
function recorder(answers) {
    const calls = [];
    const run = async (file, args, options) => {
        calls.push({ file, args, options });
        const answer = answers(args);
        if (answer instanceof Error) throw answer;
        return { code: 0, stdout: '', stderr: '', ...answer };
    };
    return { run, calls };
}
const happyPath = (mergeTree) => (args) => {
    if (args.includes('rev-parse')) return { code: 0, stdout: 'C:/repo/.git\n' };
    // A real `git init --bare` creates the directories the probe then writes into; the fake
    // has to do the same or the next fs.writeFile fails and the branch under test is masked.
    if (args.includes('init')) { mkdirSync(join(args[args.length - 1], 'objects', 'info'), { recursive: true }); return { code: 0 }; }
    if (args.includes('cat-file')) return { code: 0 };
    if (args.includes('merge-tree')) return mergeTree;
    return { code: 0 };
};

test('the git environment drops inherited overrides and pins its own', () => {
    const env = isolatedGitEnv('/tmp/empty-config');
    const keys = Object.keys(env).map((key) => key.toUpperCase());
    for (const key of keys) assert.equal(key.startsWith('GIT_') && !key.startsWith('GIT_CONFIG_') && !key.startsWith('GIT_ATTR') && !key.startsWith('GIT_NO_') && !key.startsWith('GIT_TERMINAL') && !key.startsWith('GIT_OPTIONAL'), false, 'inherited ' + key + ' survived');
    assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(env.GIT_CONFIG_SYSTEM, '/tmp/empty-config');
    assert.equal(env.GIT_CONFIG_GLOBAL, '/tmp/empty-config');
    assert.equal(env.GIT_ATTR_NOSYSTEM, '1');
    assert.equal(env.GIT_NO_REPLACE_OBJECTS, '1');
    assert.equal(env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(env.GIT_OPTIONAL_LOCKS, '0');
    assert.ok(Object.keys(env).length > 7, 'the inherited environment is kept, not replaced');
});

test('a probe without a checkout or without exact object ids answers unknown', async () => {
    const { run, calls } = recorder(() => ({ code: 0 }));
    assert.equal((await probeMerge('', BASE, HEAD, undefined, run)).status, 'unknown');
    assert.equal((await probeMerge('C:/repo', 'abc', HEAD, undefined, run)).status, 'unknown');
    assert.equal(calls.length, 0, 'a refused probe must not run git at all');
});

test('an unreachable object store or a missing commit is unknown, never a guess', async () => {
    const noStore = recorder((args) => args.includes('rev-parse') ? { code: 128, stdout: '' } : { code: 0 });
    const first = await probeMerge('C:/repo', BASE, HEAD, undefined, noStore.run);
    assert.equal(first.status, 'unknown');
    assert.match(first.reason, /object store/);

    const missing = recorder((args) => {
        if (args.includes('rev-parse')) return { code: 0, stdout: 'C:/repo/.git\n' };
        if (args.includes('init')) { mkdirSync(join(args[args.length - 1], 'objects', 'info'), { recursive: true }); return { code: 0 }; }
        if (args.includes('cat-file')) return { code: 1 };
        return { code: 0 };
    });
    const second = await probeMerge('C:/repo', BASE, HEAD, undefined, missing.run);
    assert.equal(second.status, 'unknown');
    assert.match(second.reason, /not available locally/);
});

test('a clean merge, a conflicted merge and oversized output are told apart', async () => {
    const clean = recorder(happyPath({ code: 0, stdout: TREE + '\0' }));
    assert.deepEqual(await probeMerge('C:/repo', BASE, HEAD, undefined, clean.run), { status: 'clean', tree: TREE, files: [] });

    const conflicted = recorder(happyPath({ code: 1, stdout: TREE + '\0src/a.js\0src/b.js\0' }));
    const conflict = await probeMerge('C:/repo', BASE, HEAD, undefined, conflicted.run);
    assert.equal(conflict.status, 'conflicts');
    assert.deepEqual(conflict.files, ['src/a.js', 'src/b.js']);

    const tooMany = recorder(happyPath({ code: 1, stdout: TREE + '\0' + Array.from({ length: 101 }, (_, i) => 'f' + i).join('\0') + '\0' }));
    assert.equal((await probeMerge('C:/repo', BASE, HEAD, undefined, tooMany.run)).status, 'unknown');

    const badTree = recorder(happyPath({ code: 1, stdout: 'not-a-tree\0file.js\0' }));
    assert.equal((await probeMerge('C:/repo', BASE, HEAD, undefined, badTree.run)).status, 'unknown');

    const cleanButFiles = recorder(happyPath({ code: 0, stdout: TREE + '\0file.js\0' }));
    assert.match((await probeMerge('C:/repo', BASE, HEAD, undefined, cleanButFiles.run)).reason, /Unexpected clean-merge/);
});

test('a runner that throws is reported, not propagated', async () => {
    const { run } = recorder((args) => args.includes('rev-parse') ? new Error('spawn failed') : { code: 0 });
    const answer = await probeMerge('C:/repo', BASE, HEAD, undefined, run);
    assert.equal(answer.status, 'unknown');
    assert.match(answer.reason, /spawn failed/);
});