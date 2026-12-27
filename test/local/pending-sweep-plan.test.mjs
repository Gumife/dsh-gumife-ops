/**
 * A sweep decides which kept scratch directories may be deleted. Every branch here is a
 * different answer to "is this directory ours, and may we still have it?", and the wrong one is
 * either a deletion of something that is not ours or a tree that stays on disk forever.
 *
 * The order matters and is pinned: a record is first asked whether the directory still exists
 * (a dead record is dropped, not reported as unverified forever), and only then whether the
 * path is canonical, one segment under the temporary root, named with this module's prefix, and
 * a real directory. Measuring happens last, so a record pointing outside our ownership never
 * costs a recursive walk.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { planPendingSweep, pendingRoot } from '../../lib/cli/pending-scratch.js';

const PIN = 'a'.repeat(64);

function fixture() {
    const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pending-sweep-')));
    const home = path.join(tmpRoot, 'home');
    const root = pendingRoot(home);
    fs.mkdirSync(root, { recursive: true });
    const scratch = (name, contents = 'xy') => {
        const directory = path.join(tmpRoot, name);
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, 'payload.bin'), contents);
        return directory;
    };
    const record = (name, overrides = {}) => {
        const value = {
            version: 1, kind: 'bash', pinSha256: PIN, scratch: name,
            bytes: 2, reason: 'install failed', at: new Date(0).toISOString(),
            ...overrides,
        };
        fs.writeFileSync(path.join(root, overrides.file ?? (Math.random().toString(36).slice(2) + '.json')), JSON.stringify(value));
        return value;
    };
    return { tmpRoot, home, root, scratch, record };
}

const plan = (f, extra = {}) => {
    const at = extra.now ?? 1000;
    return planPendingSweep({ home: f.home, tmpRoot: f.tmpRoot, ...extra, now: () => at });
};

test('a record whose directory is gone is dropped, not kept as unverified forever', () => {
    const f = fixture();
    try {
        const missing = path.join(f.tmpRoot, 'dsh-ops-bash-gone');
        f.record(missing);
        const { items } = plan(f);
        assert.equal(items.length, 1);
        assert.equal(items[0].decision, 'gone');
        assert.match(items[0].detail, /the registered directory is gone/u);
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a path that is not canonical is unverified and never measured', () => {
    const f = fixture();
    try {
        const directory = f.scratch('dsh-ops-bash-canon');
        f.record(f.tmpRoot + path.sep + '.' + path.sep + 'dsh-ops-bash-canon');
        const { items } = plan(f);
        assert.equal(items[0].decision, 'unverified');
        assert.equal(items[0].detail, 'the registered path is not canonical');
        assert.equal(items[0].measuredBytes, 0, 'a refused path is never walked');
        assert.equal(items[0].files, 0);
        assert.ok(fs.existsSync(directory));
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a directory that is not one segment below the temporary root stays', () => {
    const f = fixture();
    try {
        const nested = path.join(f.tmpRoot, 'sub', 'dsh-ops-bash-nested');
        fs.mkdirSync(nested, { recursive: true });
        f.record(nested);
        const { items } = plan(f);
        assert.equal(items[0].decision, 'unverified');
        assert.equal(items[0].detail, 'the registered path is not one segment below the temporary root');
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a directory without this module prefix stays, even when it is ours by location', () => {
    const f = fixture();
    try {
        f.record(f.scratch('notes'));
        const { items } = plan(f);
        assert.equal(items[0].decision, 'unverified');
        assert.equal(items[0].detail, 'the directory name is not this module own prefix');
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a plain file wearing the prefix is not a directory to delete', () => {
    const f = fixture();
    try {
        const file = path.join(f.tmpRoot, 'dsh-ops-bash-file');
        fs.writeFileSync(file, 'not a tree');
        f.record(file);
        const { items } = plan(f);
        assert.equal(items[0].decision, 'unverified');
        assert.equal(items[0].detail, 'the registered path is not a plain directory');
        assert.ok(fs.existsSync(file));
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a directory inside the budget is kept and its size is measured', () => {
    const f = fixture();
    try {
        f.record(f.scratch('dsh-ops-bash-kept', 'abcde'));
        const { items } = plan(f);
        assert.equal(items[0].decision, 'kept');
        assert.equal(items[0].detail, 'inside the retention budget');
        assert.equal(items[0].measuredBytes, 5);
        assert.equal(items[0].files, 1);
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('the count budget keeps the newest and reclaims the rest', () => {
    const f = fixture();
    try {
        f.record(f.scratch('dsh-ops-bash-new'), { at: new Date(900).toISOString() });
        f.record(f.scratch('dsh-ops-bash-old'), { at: new Date(100).toISOString() });
        const { items } = plan(f, { keepCount: 1 });
        const byName = new Map(items.map((item) => [path.basename(item.scratch), item]));
        assert.equal(byName.get('dsh-ops-bash-new').decision, 'kept');
        assert.equal(byName.get('dsh-ops-bash-old').decision, 'reclaimable');
        assert.equal(byName.get('dsh-ops-bash-old').detail, 'outside the byte or count budget');
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('the byte budget is measured against what is already kept', () => {
    const f = fixture();
    try {
        f.record(f.scratch('dsh-ops-bash-big', '0123456789'), { at: new Date(900).toISOString() });
        f.record(f.scratch('dsh-ops-bash-small', 'x'), { at: new Date(800).toISOString() });
        const { items } = plan(f, { keepBytes: 10 });
        const byName = new Map(items.map((item) => [path.basename(item.scratch), item]));
        assert.equal(byName.get('dsh-ops-bash-big').decision, 'kept');
        assert.equal(byName.get('dsh-ops-bash-small').decision, 'reclaimable');
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('the age budget says so in its own words, and only for the record that is old', () => {
    const f = fixture();
    try {
        f.record(f.scratch('dsh-ops-bash-stale'), { at: new Date(0).toISOString() });
        f.record(f.scratch('dsh-ops-bash-fresh'), { at: new Date(900).toISOString() });
        const { items } = plan(f, { now: 1000, keepAgeMs: 500 });
        const byName = new Map(items.map((item) => [path.basename(item.scratch), item]));
        assert.equal(byName.get('dsh-ops-bash-stale').decision, 'reclaimable');
        assert.equal(byName.get('dsh-ops-bash-stale').detail, 'older than the age budget');
        assert.equal(byName.get('dsh-ops-bash-fresh').decision, 'kept');
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});

test('a record that cannot authorize a deletion is named, never interpreted', () => {
    const f = fixture();
    try {
        f.record(f.scratch('dsh-ops-bash-ok'));
        fs.writeFileSync(path.join(f.root, 'broken.json'), '{not json');
        fs.writeFileSync(path.join(f.root, 'version.json'), JSON.stringify({ version: 2, kind: 'bash' }));
        fs.writeFileSync(path.join(f.root, 'relative.json'), JSON.stringify({
            version: 1, kind: 'bash', pinSha256: PIN, scratch: 'relative/path',
            bytes: 0, reason: 'r', at: new Date(0).toISOString(),
        }));
        fs.writeFileSync(path.join(f.root, 'stamped.json'), JSON.stringify({
            version: 1, kind: 'bash', pinSha256: PIN, scratch: f.scratch('dsh-ops-bash-stamp'),
            bytes: 0, reason: 'r', at: 'not a date',
        }));
        const { items, invalid } = plan(f);
        assert.equal(items.length, 1, 'only the well-formed record is interpreted');
        assert.equal(invalid.length, 4, JSON.stringify(invalid.map((file) => path.basename(file))));
        assert.ok(invalid.every((file) => file.endsWith('.json')));
    }
    finally { fs.rmSync(f.tmpRoot, { recursive: true, force: true }); }
});
