// pinnedBashExecutable is the guard between a test run and a wrong binary: it resolves a
// candidate, refuses a relative path, then proves the digest and the MSYS sibling. Only the
// refusal branches are pinned here -- a matching digest needs the provisioned pinned runtime,
// which this machine does not have to hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pinnedBashExecutable } from '../../lib/shells/pinned.js';

test('no candidate is undefined when not required, and a named remedy when it is', () => {
    const env = {};
    assert.equal(pinnedBashExecutable({ env, bundleRoot: join(tmpdir(), 'no-such-bundle'), required: false }), undefined);
    assert.throws(
        () => pinnedBashExecutable({ env, bundleRoot: join(tmpdir(), 'no-such-bundle') }),
        /Pinned Bash is unavailable.*provision-shells --bash --pin <file>.*DSH_OPS_TEST_BASH/su);
});

test('a relative path is refused before anything is read', () => {
    assert.throws(() => pinnedBashExecutable({ file: 'bin/bash.exe' }), /must be an absolute executable path/u);
});

test('a file that cannot be the pinned binary is refused by digest, not by existence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ops-pinned-'));
    try {
        const file = join(dir, 'bash.exe');
        writeFileSync(file, 'not the pinned binary\n');
        assert.throws(() => pinnedBashExecutable({ file }), /does not match the pinned executable SHA-256/u);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// Not covered here: the matching-digest path and the missing MSYS sibling that follows it.
// Reaching either needs a file whose sha256 equals the pin, which only the provisioned
// runtime can supply; fabricating one would test the fixture, not the guard.