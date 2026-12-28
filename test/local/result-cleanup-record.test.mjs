/**
 * The cleanup ledger is a directory of JSON files that later runs delete, so parsing is the only
 * gate between a corrupt or foreign file and a deletion. `listPendingCleanup` reports what the
 * parser accepted; six mutants showed three of those decisions unobserved: a record written by a
 * different version, a negative attempt count, and a reason string no reader expects.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { listPendingCleanup, setCleanupRegistryDir } from '../../lib/kernel/result-cleanup-registry.js';

const ROOT = path.join(os.tmpdir(), 'rgv-root');
const key = createHash('sha256').update(ROOT).digest('hex');

function withLedger(run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgv-ledger-'));
    setCleanupRegistryDir(dir);
    try {
        return run(dir);
    }
    finally {
        setCleanupRegistryDir(undefined);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const record = (extra = {}) => ({
    version: 1, root: ROOT, sessionHeading: 's', workspaceRoot: '', createdAt: 1, lastAttemptAt: 2,
    attempts: 3, lastReason: 'read-only', hostBoot: 'b', state: 'pending', ...extra,
});

const write = (dir, value) => fs.writeFileSync(path.join(dir, key + '.json'), JSON.stringify(value));

test('a record this build wrote is read back with its facts', () => {
    withLedger((dir) => {
        write(dir, record());
        const [entry] = listPendingCleanup();
        assert.ok(entry, 'the record is pending');
        assert.equal(entry.root, ROOT);
        assert.equal(entry.attempts, 3);
        assert.equal(entry.lastReason, 'read-only');
        assert.equal(entry.state, 'pending');
    });
});

test('a record from another version or another state is not pending', () => {
    withLedger((dir) => {
        write(dir, record({ version: 2 }));
        assert.deepEqual(listPendingCleanup(), [], 'a future format is not ours to delete');
        write(dir, record({ state: 'done' }));
        assert.deepEqual(listPendingCleanup(), [], 'only a pending record is a candidate');
        write(dir, record({ root: 'relative/path' }));
        assert.deepEqual(listPendingCleanup(), [], 'a relative root cannot be deleted safely');
    });
});

test('a count that cannot be a count is replaced, never carried', () => {
    withLedger((dir) => {
        write(dir, record({ attempts: -5 }));
        assert.equal(listPendingCleanup()[0].attempts, 0, 'a negative attempt count reads as zero');
        write(dir, record({ attempts: 2.5 }));
        assert.equal(listPendingCleanup()[0].attempts, 0, 'a fractional attempt count reads as zero');
        write(dir, record({ attempts: '7' }));
        assert.equal(listPendingCleanup()[0].attempts, 0, 'a string attempt count reads as zero');
    });
});

test('a reason no reader knows is narrowed instead of passed through', () => {
    withLedger((dir) => {
        write(dir, record({ lastReason: 'because I said so' }));
        assert.equal(listPendingCleanup()[0].lastReason, 'other');
        for (const reason of ['read-only', 'authority-changed', 'cache-grant-changed', 'timeout', 'eperm']) {
            write(dir, record({ lastReason: reason }));
            assert.equal(listPendingCleanup()[0].lastReason, reason, reason + ' is a reason this build knows');
        }
    });
});

test('bounded text fields are clipped rather than trusted whole', () => {
    withLedger((dir) => {
        write(dir, record({ sessionHeading: 'h'.repeat(200) }));
        assert.equal(listPendingCleanup()[0].sessionHeading.length, 64);
        write(dir, record({ sessionHeading: 42 }));
        assert.equal(listPendingCleanup()[0].sessionHeading, '', 'a non-string heading is empty, not 42');
    });
});

test('a file that is not a record is ignored, and the others still list', () => {
    withLedger((dir) => {
        fs.writeFileSync(path.join(dir, 'broken.json'), 'not json');
        write(dir, record());
        assert.equal(listPendingCleanup().length, 1);
    });
});
