/**
 * Path translation and opaque cursors are where a WSL bridge fails quietly: the tool answers,
 * and the answer is about a different file than the caller named. Nothing imported this module,
 * so every branch below was unobserved.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cursorIdentity, linuxPath, unwrapCursor, windowsDrive, windowsResult, wrapCursor, wslPath } from '../../lib/execution/wsl-paths.js';

test('a WSL UNC path names its distro and leaves a posix tail', () => {
    assert.deepEqual(wslPath('\\\\wsl.localhost\\Ubuntu\\home\\me\\a.txt'), { distro: 'Ubuntu', root: '\\\\wsl.localhost\\Ubuntu', file: '/home/me/a.txt' });
    assert.equal(wslPath('\\\\wsl$\\Ubuntu').file, '/', 'the distro root has no tail');
    assert.equal(wslPath('\\\\server\\share\\a'), undefined, 'a plain UNC share is not a distro');
    assert.equal(wslPath('C:\\work\\a.txt'), undefined);
});

test('a drive letter survives normalization and nothing else does', () => {
    assert.equal(windowsDrive('c:\\work'), 'C:');
    assert.equal(windowsDrive('\\\\?\\C:\\work'), 'C:', 'the extended prefix is stripped');
    assert.equal(windowsDrive('work\\a'), undefined);
});

test('a path is only translated for the distro that owns it', () => {
    const drives = new Map([['C:', '/mnt/c']]);
    assert.equal(linuxPath('\\\\wsl.localhost\\Ubuntu\\home\\me', 'ubuntu', drives), '/home/me', 'distro match is case-insensitive');
    assert.equal(linuxPath('\\\\wsl.localhost\\Debian\\home\\me', 'Ubuntu', drives), undefined, 'another distro is not ours');
    assert.equal(linuxPath('C:\\work\\a.txt', 'Ubuntu', drives), '/mnt/c/work/a.txt');
    assert.equal(linuxPath('D:\\work\\a.txt', 'Ubuntu', drives), undefined, 'an unmapped drive is refused');
});

test('a cursor only unwraps for the identity that wrapped it', () => {
    const identity = cursorIdentity('Ubuntu', 'a'.repeat(64));
    assert.equal(identity.length, 32);
    assert.equal(cursorIdentity('ubuntu', 'a'.repeat(64)), identity, 'the distro is case-insensitive here too');
    const inner = 's1:' + 'b'.repeat(64) + ':' + 'c'.repeat(64) + ':42:' + 'd'.repeat(64);
    assert.equal(unwrapCursor(wrapCursor(inner, identity), identity), inner, 'wrapping round-trips');
    assert.equal(unwrapCursor(wrapCursor(inner, identity), cursorIdentity('Debian', 'a'.repeat(64))), undefined, 'another identity cannot read it');
});

test('an overlong or malformed cursor is refused rather than parsed', () => {
    const identity = cursorIdentity('Ubuntu', 'a'.repeat(64));
    const inner = 's1:' + 'b'.repeat(64) + ':' + 'c'.repeat(64) + ':7:' + 'd'.repeat(64);
    assert.equal(unwrapCursor('w1:' + identity + ':' + inner + 'x'.repeat(300), identity), undefined, 'length is bounded');
    assert.equal(unwrapCursor('nope:' + inner, identity), undefined, 'the prefix is required');
    assert.equal(unwrapCursor('w1:' + identity + ':s1:zz', identity), undefined, 'the inner shape is checked');
    assert.throws(() => wrapCursor('not-a-cursor', identity), /Unsupported native WSL cursor/);
});
