/**
 * The sweep is the only place in this module that actually deletes something, and its two
 * failure paths are what keep a half-finished deletion from stranding bytes: a refused rename
 * leaves the record naming the original directory, and a refused remove rewrites the record to
 * point at the aside name so the *next* sweep can retry it.
 *
 * Neither path was exercised: the existing tests cover the gone record and a clean reclaim.
 * A regression here is invisible -- the panel and the CLI both report a tidy sweep while the
 * bytes sit in a directory nothing points at any more.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { planPendingSweep, readPendingRecords, recordPendingScratch, sweepPendingScratch, pendingRoot } from '../../lib/cli/pending-scratch.js';

const SHA = 'b'.repeat(64);

function fixture(name) {
    const home = realpathSync.native(mkdtempSync(join(os.tmpdir(), 'dsh-ops-fail-home-')));
    const tmpRoot = realpathSync.native(mkdtempSync(join(os.tmpdir(), 'dsh-ops-fail-tmp-')));
    const scratch = join(tmpRoot, 'dsh-ops-bash-' + name);
    mkdirSync(scratch);
    writeFileSync(join(scratch, 'payload.tgz'), 'bytes');
    recordPendingScratch({ root: pendingRoot(home), kind: 'bash', pinSha256: SHA, scratch, reason: 'the download did not complete' });
    return { home, tmpRoot, scratch };
}

function records(home) {
    return readPendingRecords(pendingRoot(home)).records;
}

test('a refused rename keeps the record on the original directory and frees nothing', () => {
    const f = fixture('ren');
    try {
        const logged = [];
        const result = sweepPendingScratch({
            home: f.home, tmpRoot: f.tmpRoot, keepCount: 0, keepBytes: 0, keepAgeMs: 0, now: () => 36,
            rename: () => { throw new Error('EBUSY: it is open elsewhere'); },
            log: (message) => { logged.push(message); },
        });
        assert.deepEqual(result.kept, [f.scratch], 'the directory is still the sweep problem');
        assert.deepEqual(result.removed, []);
        assert.equal(result.bytes, 0, 'nothing was freed');
        assert.equal(result.discarded.includes(f.scratch), false);
        const left = records(f.home);
        assert.equal(left.length, 1);
        assert.equal(left[0].scratch, f.scratch, 'the record still names the directory that is still there');
        assert.ok(logged.some((line) => line.includes('could not move aside')), JSON.stringify(logged));
    }
    finally { rmSync(f.home, { recursive: true, force: true }); rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a refused remove rewrites the record onto the aside name, so the next sweep can retry', () => {
    const f = fixture('rem');
    try {
        const aside = f.scratch + '.reclaim-10';
        const logged = [];
        const first = sweepPendingScratch({
            home: f.home, tmpRoot: f.tmpRoot, keepCount: 0, keepBytes: 0, keepAgeMs: 0, now: () => 36,
            remove: () => { throw new Error('EPERM: still held'); },
            log: (message) => { logged.push(message); },
        });
        assert.deepEqual(first.kept, [aside], 'the report names where the bytes now are');
        assert.deepEqual(first.removed, []);
        assert.equal(first.bytes, 0);
        const left = records(f.home);
        assert.equal(left.length, 1, 'the old record must not survive beside the new one');
        assert.equal(left[0].scratch, aside, 'the surviving record follows the directory');
        assert.equal(typeof left[0].at, 'string', 'the rewritten record still carries a readable clock');
        assert.ok(logged.some((line) => line.includes('removed nothing from the kept provision scratch')), JSON.stringify(logged));
        // The retry only works if the aside still carries this module's name and sits one segment
        // below the same root, which is what makes it visible to the next plan.
        const retried = sweepPendingScratch({ home: f.home, tmpRoot: f.tmpRoot, keepCount: 0, keepBytes: 0, keepAgeMs: 0, now: () => 37 });
        assert.deepEqual(retried.removed, [aside]);
        assert.equal(retried.bytes, 5);
        assert.deepEqual(records(f.home), [], 'and the record is gone once the bytes are');
        assert.deepEqual(readdirSync(f.tmpRoot), [], 'nothing but the payload name was left behind');
    }
    finally { rmSync(f.home, { recursive: true, force: true }); rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('an unverified record is reported with its reason and never deleted', () => {
    const f = fixture('unv');
    try {
        const outside = join(f.tmpRoot, 'not-ours');
        mkdirSync(outside);
        writeFileSync(join(outside, 'keep.txt'), 'do not delete me');
        recordPendingScratch({ root: pendingRoot(f.home), kind: 'bash', pinSha256: SHA, scratch: outside, reason: 'not ours' });
        const logged = [];
        const result = sweepPendingScratch({
            home: f.home, tmpRoot: f.tmpRoot, keepCount: 0, keepBytes: 0, keepAgeMs: 0,
            log: (message) => { logged.push(message); },
        });
        assert.ok(result.unverified.includes(outside), JSON.stringify(result));
        assert.equal(result.removed.includes(outside), false);
        assert.equal(readdirSync(outside).includes('keep.txt'), true, 'the bytes are untouched');
        assert.ok(logged.some((line) => line.includes('kept an unverified provision scratch') && line.includes('not this module own prefix')), JSON.stringify(logged));
    }
    finally { rmSync(f.home, { recursive: true, force: true }); rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a record file that cannot be read is named as unverified, not swallowed', () => {
    const f = fixture('bad');
    try {
        writeFileSync(join(pendingRoot(f.home), 'broken.json'), '{ not json');
        const result = sweepPendingScratch({ home: f.home, tmpRoot: f.tmpRoot, keepCount: 0, keepBytes: 0, keepAgeMs: 0 });
        assert.equal(result.unverified.length, 1);
        assert.match(result.unverified[0], /broken\.json$/u);
    }
    finally { rmSync(f.home, { recursive: true, force: true }); rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('the reported byte total counts only what was actually freed', () => {
    const home = realpathSync.native(mkdtempSync(join(os.tmpdir(), 'dsh-ops-fail-home-')));
    const tmpRoot = realpathSync.native(mkdtempSync(join(os.tmpdir(), 'dsh-ops-fail-tmp-')));
    try {
        const freed = join(tmpRoot, 'dsh-ops-bash-freed');
        const alsoFreed = join(tmpRoot, 'dsh-ops-bash-freed2');
        const stuck = join(tmpRoot, 'dsh-ops-bash-stuck');
        // The plan orders by record time, so the fixture states the times instead of letting two
        // writes land in the same millisecond on one machine and straddle it on another.
        for (const [directory, bytes, at] of [[freed, 'abc', 1_000], [alsoFreed, 'wxyz', 2_000], [stuck, 'defgh', 3_000]]) {
            mkdirSync(directory);
            writeFileSync(join(directory, 'payload.tgz'), bytes);
            recordPendingScratch({ root: pendingRoot(home), kind: 'bash', pinSha256: SHA, scratch: directory, reason: 'kept', now: () => at });
        }
        // Order is not the sweep's promise: the plan decides eligibility per record, and the
        // execution order follows the directory listing, which differs between file systems.
        const planned = planPendingSweep({ home, tmpRoot, keepCount: 0, keepBytes: 0, keepAgeMs: 0 });
        assert.equal(planned.items.filter((item) => item.decision === 'reclaimable').length, 3,
            'every record is reclaimable; the sweep is what tells the stuck one apart');
        const result = sweepPendingScratch({
            home, tmpRoot, keepCount: 0, keepBytes: 0, keepAgeMs: 0,
            remove: (target) => {
                if (String(target).startsWith(stuck))
                    throw new Error('EPERM');
                rmSync(target, { recursive: true, force: true });
            },
        });
        assert.deepEqual(new Set(result.removed), new Set([freed, alsoFreed]), 'both removable trees were freed, and the stuck one never reaches the list');
        assert.equal(result.bytes, 7, 'the total is the sum of what was freed, and a failed removal adds nothing');
        assert.equal(result.kept.length, 1);
        assert.match(String(result.kept[0]), /^.*dsh-ops-bash-stuck\.reclaim-/u);
    }
    finally { rmSync(home, { recursive: true, force: true }); rmSync(tmpRoot, { recursive: true, force: true }); }
});
