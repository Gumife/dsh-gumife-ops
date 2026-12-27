/**
 * The anchors are the workspace root and the configured write roots: a handful of paths every
 * file call re-resolved with `realpathSync`. They are cached now, so a repeated call does not
 * touch the filesystem again -- and a cached anchor must still notice when the path it names
 * begins pointing somewhere else, because these same anchors decide the write roots.
 *
 * Written as named cases rather than module-level assertions: a top-level throw proves only that
 * the file failed, so a mutation that trips it could not be attributed to the behaviour it broke.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { anchoredPath, canonicalAnchor } from '../../lib/authority-paths.js';

const REPO_ROOT = resolve(new URL('../../', import.meta.url).pathname.replace(/^\//u, ''));
const WORKSPACE_ROOT = dirname(REPO_ROOT);

function countingRealpath(run) {
    const real = fs.realpathSync;
    const native = real.native;
    let calls = 0;
    fs.realpathSync.native = (...args) => { calls += 1; return native.apply(real, args); };
    try {
        return run(() => calls);
    }
    finally {
        fs.realpathSync.native = native;
    }
}

test('a repeated anchor must come from the cache, not the filesystem', () => {
    countingRealpath((calls) => {
        const first = canonicalAnchor(WORKSPACE_ROOT);
        const afterFirst = calls();
        assert.ok(afterFirst >= 1, 'the first call resolves the anchor');
        for (let index = 0; index < 5; index += 1)
            assert.equal(canonicalAnchor(WORKSPACE_ROOT), first);
        assert.equal(calls(), afterFirst, `a repeated anchor must come from the cache, got ${calls()} calls`);
    });
});

test('a path resolved through a cached anchor adds no realpath', () => {
    countingRealpath((calls) => {
        const first = canonicalAnchor(WORKSPACE_ROOT);
        const before = calls();
        const anchored = anchoredPath(`${WORKSPACE_ROOT}/dsh-ops-local/package.json`, [WORKSPACE_ROOT]);
        assert.equal(calls(), before, 'resolving a path through a cached anchor adds no realpath');
        assert.equal(anchored, join(first, 'dsh-ops-local', 'package.json'),
            'the anchored path is the canonical anchor plus the relative part');
    });
});

test('an anchor whose path now points elsewhere must be re-resolved', (t) => {
    const base = fs.mkdtempSync(join(tmpdir(), 'ops-anchor-refresh-'));
    const link = join(base, 'linked');
    const drop = (target) => { try { fs.unlinkSync(target); } catch { try { fs.rmdirSync(target); } catch { } } };
    try {
        fs.mkdirSync(join(base, 'first'));
        try {
            fs.symlinkSync(join(base, 'first'), link, 'junction');
        }
        catch {
            t.skip('a junction needs a filesystem that supports one');
            return;
        }
        const before = canonicalAnchor(link);
        assert.equal(before, join(fs.realpathSync.native(base), 'first'), 'the anchor starts at the first target');
        drop(link);
        fs.mkdirSync(join(base, 'second'));
        fs.symlinkSync(join(base, 'second'), link, 'junction');
        assert.equal(canonicalAnchor(link), join(fs.realpathSync.native(base), 'second'),
            'an anchor whose path now points elsewhere must be re-resolved');
    }
    finally {
        try { drop(link); } catch { /* junction */ }
        fs.rmSync(base, { recursive: true, force: true });
    }
});
