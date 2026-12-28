/**
 * `bin/native-runtime.mjs` is the release tool that stages and validates native workers. Most of it
 * needs a 166 MB payload, but its argument contract is checked before any of that: an unknown verb
 * and a scope flag on the wrong verb both refuse by name. That is the part a caller can get wrong
 * from the command line, and nothing tested it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'bin', 'native-runtime.mjs');

function run(...args) {
    return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
}

test('an unknown verb is refused by name, before any payload is read', () => {
    const result = run('bogus');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Error: Expected stage or check/u, 'the thrown message, not the source line node echoes with it');
});

test('a scope flag on the wrong verb is refused instead of ignored', () => {
    const result = run('stage', '--staged');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--staged only applies to check/u);
    assert.match(result.stderr, /stage always names its targets/u, 'the refusal says what to do instead');
});
