/**
 * `planPendingSweep` decides which kept scratch directories may be deleted. Every wrong answer
 * has a cost: refuse one and the disk fills, accept one and the sweep removes a directory that
 * was never ours. The existing tests cover the record round trip and the gone-directory discard,
 * but not the ownership ladder itself, and the ladder is what authorizes a delete.
 *
 * The order matters and is pinned here: existence is decided first, so a record naming a path
 * that no longer exists is `gone` rather than `unverified` (otherwise a dead entry lives forever),
 * then the path must already be canonical, one segment below the temporary root, named with this
 * module's prefix, and a plain directory. Only then does the retention budget apply.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { planPendingSweep, recordPendingScratch } from '../../lib/cli/pending-scratch.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');
const work = path.join(ROOT_DIR, '.scratch');
fs.mkdirSync(work, { recursive: true });
const PIN = 'a'.repeat(64);

function fixture() {
    const home = fs.mkdtempSync(path.join(work, 'pending-plan-'));
    const tmpRoot = path.join(home, 'tmp');
    const pending = path.join(home, 'dsh-ops', 'pending');
    fs.mkdirSync(tmpRoot, { recursive: true });
    fs.mkdirSync(pending, { recursive: true });
    const keep = (name, contents = 'x') => {
        const directory = path.join(tmpRoot, name);
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, 'payload.bin'), contents);
        return fs.realpathSync.native(directory);
    };
    const record = (scratch, at = '2026-12-27T00:00:00.000Z', extra = {}) => {
        const value = { version: 1, kind: 'bash', pinSha256: PIN, scratch, bytes: 0, reason: 'kept after a failed download', at, ...extra };
        const tag = createHash('sha256').update(scratch).digest('hex').slice(0, 10);
        const file = path.join(pending, 'bash-' + PIN.slice(0, 12) + '-' + tag + '.json');
        fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
        return file;
    };
    // `now` here is a clock function, not a value (unlike reclaimNiubashSiblings, which takes one).
    const plan = (options = {}) => planPendingSweep({ home, tmpRoot, now: () => Date.parse('2026-12-27T12:00:00.000Z'), ...options });
    return { home, tmpRoot, pending, keep, record, plan, base: path.basename(tmpRoot) };
}

test('a record whose directory is gone is dropped by a sweep, not kept as unverified', () => {
    const f = fixture();
    try {
        const gone = path.join(f.tmpRoot, 'dsh-ops-bash-gone001');
        f.record(gone);
        const { items } = f.plan();
        assert.equal(items.length, 1);
        assert.equal(items[0].decision, 'gone');
        assert.match(items[0].detail, /is gone; a sweep drops the record/u);
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('a path that is not already canonical is unverified even when it resolves here', () => {
    const f = fixture();
    try {
        const real = f.keep('dsh-ops-bash-noncan1');
        // Built as a string on purpose: path.join would normalize the `..` away and the point here
        // is a spelled path that resolves to the same directory without being its canonical form.
        const spelled = f.tmpRoot + '/../' + path.basename(f.tmpRoot) + '/dsh-ops-bash-noncan1';
        assert.notEqual(spelled, real, 'the fixture must differ from its canonical form');
        f.record(spelled);
        const [item] = f.plan().items;
        assert.equal(item.decision, 'unverified');
        assert.equal(item.detail, 'the registered path is not canonical');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('a path deeper than one segment under the temporary root is unverified', () => {
    const f = fixture();
    try {
        const nested = path.join(f.tmpRoot, 'sub');
        fs.mkdirSync(nested, { recursive: true });
        const directory = path.join(nested, 'dsh-ops-bash-nested1');
        fs.mkdirSync(directory);
        f.record(fs.realpathSync.native(directory));
        const [item] = f.plan().items;
        assert.equal(item.decision, 'unverified');
        assert.equal(item.detail, 'the registered path is not one segment below the temporary root');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('a directory this module did not name is unverified', () => {
    const f = fixture();
    try {
        const directory = path.join(f.tmpRoot, 'notes');
        fs.mkdirSync(directory);
        f.record(fs.realpathSync.native(directory));
        const [item] = f.plan().items;
        assert.equal(item.decision, 'unverified');
        assert.equal(item.detail, 'the directory name is not this module own prefix');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('a regular file and a link wear the name without earning the delete', () => {
    const f = fixture();
    try {
        const file = path.join(f.tmpRoot, 'dsh-ops-bash-file001');
        fs.writeFileSync(file, 'not a tree');
        f.record(fs.realpathSync.native(file));
        const real = f.keep('dsh-ops-bash-target1');
        const link = path.join(f.tmpRoot, 'dsh-ops-bash-link001');
        let linked = true;
        try {
            fs.symlinkSync(real, link, 'junction');
            f.record(fs.realpathSync.native(link) === link ? link : link);
        }
        catch {
            linked = false;
        }
        const { items } = f.plan();
        const fileItem = items.find((item) => item.scratch === file);
        assert.equal(fileItem.decision, 'unverified');
        assert.equal(fileItem.detail, 'the registered path is not a plain directory');
        if (linked) {
            const linkItem = items.find((item) => item.scratch === link);
            assert.ok(linkItem, 'the link record is listed');
            assert.equal(linkItem.decision, 'unverified', 'a link is not a plain directory even with the right name');
        }
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('a fresh directory inside every budget is kept, and its size is measured', () => {
    const f = fixture();
    try {
        const directory = f.keep('dsh-ops-bash-fresh01', 'abcd');
        f.record(directory);
        const [item] = f.plan().items;
        assert.equal(item.decision, 'kept');
        assert.equal(item.detail, 'inside the retention budget');
        assert.equal(item.measuredBytes, 4);
        assert.equal(item.files, 1);
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('the count budget reclaims the oldest, newest first', () => {
    const f = fixture();
    try {
        const newest = f.keep('dsh-ops-bash-new001');
        const middle = f.keep('dsh-ops-bash-mid001');
        const oldest = f.keep('dsh-ops-bash-old001');
        f.record(newest, '2026-12-27T09:00:00.000Z');
        f.record(middle, '2026-12-27T08:00:00.000Z');
        f.record(oldest, '2026-12-27T07:00:00.000Z');
        const { items } = f.plan({ keepCount: 2 });
        const decision = new Map(items.map((item) => [item.scratch, item]));
        assert.equal(decision.get(newest).decision, 'kept');
        assert.equal(decision.get(middle).decision, 'kept');
        assert.equal(decision.get(oldest).decision, 'reclaimable');
        assert.equal(decision.get(oldest).detail, 'outside the byte or count budget');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('the age budget names its own reason, which is what makes it actionable', () => {
    const f = fixture();
    try {
        const stale = f.keep('dsh-ops-bash-stale01');
        f.record(stale, '2026-12-01T00:00:00.000Z');
        const [item] = f.plan({ keepAgeMs: 24 * 60 * 60 * 1000 }).items;
        assert.equal(item.decision, 'reclaimable');
        assert.equal(item.detail, 'older than the age budget');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('the byte budget reclaims even a recent directory once the total is over it', () => {
    const f = fixture();
    try {
        const big = f.keep('dsh-ops-bash-big001', 'x'.repeat(64));
        f.record(big, '2026-12-27T11:00:00.000Z');
        const [item] = f.plan({ keepBytes: 16 }).items;
        assert.equal(item.decision, 'reclaimable');
        assert.equal(item.detail, 'outside the byte or count budget');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('a tie on time falls back to the path, so the same two records always decide the same way', () => {
    const f = fixture();
    try {
        const a = f.keep('dsh-ops-bash-tie001');
        const b = f.keep('dsh-ops-bash-tie002');
        const at = '2026-12-27T10:00:00.000Z';
        f.record(a, at);
        f.record(b, at);
        const decisions = f.plan({ keepCount: 1 }).items;
        const kept = decisions.filter((item) => item.decision === 'kept');
        assert.equal(kept.length, 1);
        assert.equal(kept[0].scratch, [a, b].sort()[0], 'the earlier path wins the tie');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('a record that cannot authorize anything is named, never interpreted', () => {
    const f = fixture();
    try {
        const broken = path.join(f.pending, 'bash-broken.json');
        fs.writeFileSync(broken, '{ not json');
        const wrongShape = path.join(f.pending, 'bash-wrong.json');
        fs.writeFileSync(wrongShape, JSON.stringify({ version: 1, kind: 'sh', pinSha256: PIN, scratch: f.tmpRoot, bytes: 0, reason: 'x', at: '2026-12-27T00:00:00.000Z' }));
        const real = f.keep('dsh-ops-bash-good001');
        f.record(real);
        const { items, invalid } = f.plan();
        assert.deepEqual(invalid.sort(), [broken, wrongShape].sort());
        assert.equal(items.length, 1, 'only the valid record reaches the plan');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});

test('the record writer and the planner agree on what a kept directory looks like', () => {
    const f = fixture();
    try {
        const directory = path.join(f.tmpRoot, 'dsh-ops-bash-roundtrip');
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, 'a.bin'), '12345');
        const written = recordPendingScratch({
            root: f.pending, kind: 'bash', pinSha256: PIN, scratch: directory,
            reason: 'a failed download left this behind', now: () => Date.parse('2026-12-27T10:00:00.000Z'),
        });
        const [item] = f.plan({ keepCount: 1 }).items;
        assert.equal(item.decision, 'kept');
        assert.equal(item.scratch, written.scratch);
        assert.equal(item.bytes, 5, 'the writer recorded the bytes it saw');
        assert.equal(item.at, '2026-12-27T10:00:00.000Z');
    }
    finally { fs.rmSync(f.home, { recursive: true, force: true }); }
});
