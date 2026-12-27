/**
 * `reclaimNiubashSiblings` decides what to do with the trees a previous install left beside the
 * payload: reuse a verified staged tree, restore a verified previous one, or delete what is not
 * needed. The failure paths were pinned first (a refused rename or remove is a failed reclaim,
 * not a quiet kept); these are the other half -- the paths that run when nothing goes wrong, and
 * the ones that decide *not* to touch something.
 *
 * Each of those is a distinct decision with its own reason, and every one of them is reachable
 * through the injected verify/rename/remove seams this module already offers.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { reclaimNiubashSiblings } from '../../lib/cli/niubash-payload.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const work = path.join(ROOT, '.scratch');
fs.mkdirSync(work, { recursive: true });

function fixture() {
    const root = fs.mkdtempSync(path.join(work, 'reclaim-decisions-'));
    const parent = path.join(root, 'dsh-ops');
    fs.mkdirSync(parent, { recursive: true });
    const target = path.join(parent, 'niubash');
    const sibling = (name, contents = 'x') => {
        const directory = path.join(parent, name);
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, 'niu.exe'), contents);
        return directory;
    };
    return { root, parent, target, sibling, base: path.basename(target) };
}

test('a parent directory with no siblings is simply empty, not an error', () => {
    const f = fixture();
    try {
        assert.deepEqual(reclaimNiubashSiblings(f.target, { verify: () => 'ok' }), []);
        fs.rmdirSync(f.parent);
        assert.deepEqual(reclaimNiubashSiblings(f.target, { verify: () => 'ok' }), [],
            'an absent parent is the same answer as an empty one');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('the target itself and unrelated neighbours are not candidates', () => {
    const f = fixture();
    try {
        fs.mkdirSync(f.target, { recursive: true });
        f.sibling('unrelated');
        f.sibling(f.base + 'x');
        const decisions = reclaimNiubashSiblings(f.target, { verify: () => 'ok' });
        assert.deepEqual(decisions.map((entry) => path.basename(entry.path)), [],
            'only names that extend the target are considered');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a dry run reports the same decision without touching the disk', () => {
    const f = fixture();
    try {
        fs.mkdirSync(f.target, { recursive: true });
        const staged = f.sibling(f.base + '.stage-dry', 'abc');
        const calls = [];
        const decisions = reclaimNiubashSiblings(f.target, {
            dryRun: true,
            verify: () => 'ok',
            rename: (from, to) => { calls.push(['rename', from, to]); },
            remove: (aside) => { calls.push(['remove', aside]); },
        });
        assert.equal(decisions.length, 1);
        assert.equal(decisions[0].action, 'removed');
        assert.equal(decisions[0].bytes, 3, 'the reported size is the tree, not the decision');
        assert.deepEqual(calls, [], 'a dry run must not call either seam');
        assert.ok(fs.existsSync(staged), 'and the bytes are still where they were');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a sibling that is not a plain directory is kept for a human to look at', () => {
    const f = fixture();
    try {
        fs.mkdirSync(f.target, { recursive: true });
        const plain = path.join(f.parent, f.base + '.stage-file');
        fs.writeFileSync(plain, 'not a tree');
        const decisions = reclaimNiubashSiblings(f.target, { verify: () => 'ok' });
        assert.equal(decisions.length, 1);
        assert.equal(decisions[0].action, 'kept');
        assert.equal(decisions[0].detail, 'the sibling is not a plain directory');
        assert.equal(decisions[0].bytes, 0);
        assert.ok(fs.existsSync(plain));
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a tree that does not verify is kept, and the reason names which tree it was', () => {
    const f = fixture();
    try {
        fs.mkdirSync(f.target, { recursive: true });
        const staged = f.sibling(f.base + '.stage-bad');
        const previous = f.sibling(f.base + '.previous-bad');
        const remove = () => { throw new Error('must not be called'); };
        const decisions = reclaimNiubashSiblings(f.target, { verify: () => { throw new Error('no'); }, remove });
        const byPath = new Map(decisions.map((entry) => [entry.path, entry]));
        assert.equal(byPath.get(staged).action, 'kept');
        assert.equal(byPath.get(staged).detail, 'the staged tree does not verify');
        assert.equal(byPath.get(previous).action, 'kept');
        assert.equal(byPath.get(previous).detail, 'the previous tree does not verify');
        assert.ok(fs.existsSync(staged) && fs.existsSync(previous));
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a verified staged tree is reused when the target is missing', () => {
    const f = fixture();
    try {
        const staged = f.sibling(f.base + '.stage-good');
        const logged = [];
        const decisions = reclaimNiubashSiblings(f.target, { verify: () => 'ok', log: (message) => { logged.push(message); } });
        assert.equal(decisions.length, 1);
        assert.equal(decisions[0].action, 'reused');
        assert.equal(decisions[0].path, staged);
        assert.ok(fs.existsSync(f.target), 'the staged tree took the target name');
        assert.ok(!fs.existsSync(staged));
        assert.equal(logged.length, 1);
        assert.match(logged[0], /reused a complete staged Niubash tree/u);
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a verified previous tree is restored only when the target is missing', () => {
    const f = fixture();
    try {
        const previous = f.sibling(f.base + '.previous-good');
        const logged = [];
        const restored = reclaimNiubashSiblings(f.target, { verify: () => 'ok', log: (message) => { logged.push(message); } });
        assert.equal(restored[0].action, 'restored');
        assert.match(logged[0], /restored the previous Niubash tree/u);
        assert.ok(fs.existsSync(f.target));
        assert.ok(!fs.existsSync(previous));
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('staged trees are decided before previous ones, each in directory order', () => {
    const f = fixture();
    try {
        fs.mkdirSync(f.target, { recursive: true });
        const earlier = f.sibling(f.base + '.stage-a');
        const later = f.sibling(f.base + '.stage-b');
        const previous = f.sibling(f.base + '.previous-a');
        const order = reclaimNiubashSiblings(f.target, { verify: () => 'ok' }).map((entry) => entry.path);
        assert.deepEqual(order.slice(0, 2), [earlier, later].filter((p) => order.includes(p)).slice(0, 2));
        assert.ok(order.indexOf(previous) === order.length - 1, 'the previous tree is decided last');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a removal moves the tree aside under the clock it was given', () => {
    const f = fixture();
    try {
        fs.mkdirSync(f.target, { recursive: true });
        const staged = f.sibling(f.base + '.stage-now', 'xy');
        const seen = [];
        const decisions = reclaimNiubashSiblings(f.target, {
            verify: () => 'ok',
            now: 36,
            rename: (from, to) => { seen.push(to); fs.renameSync(from, to); },
            remove: (aside) => { assert.ok(aside.endsWith(staged + '.reclaim-10')); },
        });
        assert.equal(decisions[0].action, 'removed');
        assert.deepEqual(seen, [staged + '.reclaim-10'], '36 in base 36 is 10');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
