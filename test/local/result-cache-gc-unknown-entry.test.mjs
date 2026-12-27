/**
 * A cache root is reclaimable only when the sweep can account for every entry inside it. One
 * unrecognised name and the whole root is unknown -- deliberately conservative, because the
 * alternative is deleting a directory whose contents were never understood. Nothing asserted
 * this: the owner test checks `states.unknown === 0` for a well-formed root, which the
 * stray-entry path can never exercise.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runResultCacheGc } from '../../lib/kernel/result-cache-gc.js';

const hex = (char) => char.repeat(64);

function build(stray) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ops-gc-stray-'));
    const rootName = 'dsh-ops-results-' + hex('a');
    const shard = path.join(base, rootName, 's-' + hex('b'));
    fs.mkdirSync(shard, { recursive: true });
    fs.writeFileSync(path.join(shard, 'lock'), '');
    if (stray !== undefined) fs.writeFileSync(path.join(base, rootName, stray), 'x');
    const old = new Date(Date.now() - 3600_000);
    for (const target of [path.join(shard, 'lock'), shard, path.join(base, rootName)]) fs.utimesSync(target, old, old);
    return base;
}

function sweep(base, removed) {
    return runResultCacheGc({
        dir: base, scope: 'all', apply: true, writersStopped: true, now: Date.now(),
        budget: { sweepEnabled: true, maxAgeMs: 0, maxRoots: 0, maxTotalBytes: 0 },
        remove: (inspection) => removed.push(inspection.name),
        complete: () => {},
    });
}

test('a well-formed root is reclaimed, so the stray case below means something', () => {
    const base = build(undefined);
    const removed = [];
    try {
        const report = sweep(base, removed);
        assert.equal(report.states.unknown, 0, 'a clean root is not unknown');
        assert.equal(removed.length, 1, 'and it is removed');
    }
    finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('one unrecognised entry makes the whole root unknown, and it is not removed', () => {
    const base = build('stray.txt');
    const removed = [];
    try {
        const report = sweep(base, removed);
        assert.equal(report.states.unknown, 1, JSON.stringify(report.states));
        assert.equal(report.details[0]?.reason, 'unknown-entry', JSON.stringify(report.details[0]));
        assert.equal(report.reclaimable, 0, 'unknown roots are never candidates');
        assert.equal(removed.length, 0, 'and nothing was deleted');
        assert.ok(fs.existsSync(path.join(base, 'dsh-ops-results-' + hex('a'))), 'the directory survives');
    }
    finally { fs.rmSync(base, { recursive: true, force: true }); }
});
