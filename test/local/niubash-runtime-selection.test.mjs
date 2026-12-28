/**
 * `lib/niubash/runtime.js` decides whether the pinned niubash payload may be used. Most of it needs
 * a 166 MB tree, but three entry points do not: what counts as its executable, where a prepared
 * runtime lives, and what selection refuses. Those three are what a caller meets first, and a wrong
 * answer there is the difference between 'payload missing' and 'shell silently unavailable'.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { isNiubashExecutable, niubashPreparedRoot, selectNiubash } from '../../lib/niubash/runtime.js';

test('only a niu.exe basename counts as the executable, whatever the directory', () => {
    assert.equal(isNiubashExecutable('/payload/niu.exe'), true);
    assert.equal(isNiubashExecutable('C:\\payload\\NIU.EXE'), true, 'case is folded');
    assert.equal(isNiubashExecutable('niu.exe'), true, 'the basename is what is judged');
    assert.equal(isNiubashExecutable('/payload/niu.sh'), false);
    assert.equal(isNiubashExecutable(''), false);
});

test('the prepared root is named by the payload, not by the host', () => {
    const first = niubashPreparedRoot({ DSH_HOME: '/home/one' });
    const second = niubashPreparedRoot({ DSH_HOME: '/home/two' });
    assert.equal(path.basename(path.dirname(first)), 'niubash-prepared');
    assert.match(path.basename(first), /^[a-f0-9]{64}$/u, 'a prepared root carries a payload digest');
    assert.equal(path.basename(first), path.basename(second), 'two hosts with the same payload share the name');
    assert.notEqual(first, second, 'but they do not share the path');
});

test('a relative selection is refused as unusable, with the reason named', () => {
    assert.throws(() => selectNiubash('niu.exe'), (error) => {
        assert.match(error.message, /^EXECUTOR_UNAVAILABLE:/u);
        assert.match(error.message, /expected an absolute niu.exe path/u);
        assert.match(error.message, /dsh-ops provision-shells --bash/u, 'the refusal names the repair');
        return true;
    });
});

test('a missing payload reports the missing member, not a bare ENOENT', () => {
    assert.throws(() => selectNiubash(path.join(path.sep, 'no-such-payload', 'niu.exe')), (error) => {
        assert.match(error.message, /^EXECUTOR_UNAVAILABLE:/u);
        assert.match(error.message, /missing/u);
        return true;
    });
});
