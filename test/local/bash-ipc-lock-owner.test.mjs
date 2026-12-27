/**
 * The bash IPC lifecycle lock decides who may stage a private runtime copy. Two ways it can be
 * wrong are both silent-ish and expensive: believing a dead owner is alive turns every command
 * into a permanent `lock-busy`, and believing a live owner is dead lets two hosts stage at once.
 * `lockOwnerState` is the only place that judgement is made, and `EPERM` there means "exists under
 * another account", not "gone".
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
    lockOwnerState, recoverBashLifecycleLock, withLifecycleLock,
} from '../../lib/bash-ipc-lifecycle.js';

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-'));
    return { root, lock: path.join(root, '.ops-lifecycle-lock') };
}
function writeOwner(lock, body) {
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(path.join(lock, 'owner.json'), body);
}
const gone = () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); };
const other = () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); };

test('a lock with no readable owner names no pid and is never assumed alive', () => {
    const f = fixture();
    try {
        writeOwner(f.lock, 'not json');
        assert.deepEqual(lockOwnerState(f.lock, { probe: () => { throw new Error('must not probe'); } }), { alive: false });
        fs.writeFileSync(path.join(f.lock, 'owner.json'), JSON.stringify({ pid: 0 }));
        assert.deepEqual(lockOwnerState(f.lock, { probe: gone }), { alive: false }, 'a zero pid is not an owner');
        fs.writeFileSync(path.join(f.lock, 'owner.json'), JSON.stringify({ pid: 1.5 }));
        assert.deepEqual(lockOwnerState(f.lock, { probe: gone }), { alive: false }, 'a fractional pid is not an owner');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('only ESRCH proves the owner is gone; a stranger account still counts as alive', () => {
    const f = fixture();
    try {
        writeOwner(f.lock, JSON.stringify({ pid: 424242 }));
        assert.deepEqual(lockOwnerState(f.lock, { probe: () => {} }), { pid: 424242, alive: true });
        assert.deepEqual(lockOwnerState(f.lock, { probe: gone }), { pid: 424242, alive: false });
        assert.deepEqual(lockOwnerState(f.lock, { probe: other }), { pid: 424242, alive: true },
            'EPERM means the process exists under another account; only ESRCH proves it is gone');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('an uncontended lock records this process as its owner and leaves nothing behind', () => {
    const f = fixture();
    try {
        const seen = [];
        const value = withLifecycleLock(f.root, () => { seen.push(fs.readFileSync(path.join(f.lock, 'owner.json'), 'utf8')); return 'ran'; });
        assert.equal(value, 'ran');
        assert.equal(seen.length, 1);
        assert.match(seen[0], new RegExp('"pid":' + process.pid + ','), 'the owner is this process');
        assert.match(seen[0], /"token":"[A-Za-z0-9-]+"/u, 'and it carries a token');
        assert.equal(fs.existsSync(f.lock), false, 'the lock directory is released');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a zero attempt budget still makes one attempt', () => {
    const f = fixture();
    try {
        assert.equal(withLifecycleLock(f.root, () => 'ran', { attempts: 0 }), 'ran',
            'the bound is a floor, not a multiplier: zero attempts must not turn a free lock into a busy one');
        assert.equal(fs.existsSync(f.lock), false);
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a nested call in the same process does not deadlock on its own lock', () => {
    const f = fixture();
    try {
        const value = withLifecycleLock(f.root, () => withLifecycleLock(f.root, () => 'inner'));
        assert.equal(value, 'inner');
        assert.equal(fs.existsSync(f.lock), false);
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a live owner is reported as contention, a dead one as a lock to clear', () => {
    const f = fixture();
    try {
        writeOwner(f.lock, JSON.stringify({ pid: process.pid }));
        assert.throws(() => withLifecycleLock(f.root, () => 'never', { attempts: 2, wait: () => {} }),
            (error) => error.code === 'bash-lifecycle-lock-contended' && new RegExp('pid ' + process.pid, 'u').test(error.message));
        fs.writeFileSync(path.join(f.lock, 'owner.json'), JSON.stringify({ pid: 999999 }));
        assert.throws(() => withLifecycleLock(f.root, () => 'never', { attempts: 2, wait: () => {} }),
            (error) => error.code === 'bash-lifecycle-lock-busy' && /no longer running/u.test(error.message));
        fs.rmSync(path.join(f.lock, 'owner.json'));
        assert.throws(() => withLifecycleLock(f.root, () => 'never', { attempts: 2, wait: () => {} }),
            (error) => error.code === 'bash-lifecycle-lock-busy', 'a lock with no owner.json is busy too');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a lock that cannot record its owner is released, so a retry starts clean', () => {
    const f = fixture();
    try {
        assert.throws(() => withLifecycleLock(f.root, () => 'never', {
            writeOwner: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
        }), (error) => error.code === 'bash-lifecycle-lock-unrecorded');
        assert.equal(fs.existsSync(f.lock), false, 'the attempt must not leave a lock nobody can name');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('the failure inside the critical section still releases the lock', () => {
    const f = fixture();
    try {
        assert.throws(() => withLifecycleLock(f.root, () => { throw new Error('boom'); }), /boom/u);
        assert.equal(fs.existsSync(f.lock), false);
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('operator recovery refuses to guess and only clears a dead owner', () => {
    const f = fixture();
    try {
        writeOwner(f.lock, JSON.stringify({ pid: process.pid }));
        assert.throws(() => recoverBashLifecycleLock(f.root), /must be confirmed/u);
        assert.equal(fs.existsSync(f.lock), true, 'an unconfirmed recovery does nothing');
        assert.throws(() => recoverBashLifecycleLock(f.root, { confirmedStopped: true }), /still alive/u);
        fs.writeFileSync(path.join(f.lock, 'owner.json'), JSON.stringify({ pid: 999999 }));
        recoverBashLifecycleLock(f.root, { confirmedStopped: true });
        assert.equal(fs.existsSync(f.lock), false, 'a dead owner is cleared');
    }
    finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
