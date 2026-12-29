/**
 * `bin/native-runtime.mjs` is the release tool that stages and validates native workers. Most of it
 * needs a 166 MB payload, but its argument contract is checked before any of that: an unknown verb
 * and a scope flag on the wrong verb both refuse by name. That is the part a caller can get wrong
 * from the command line, and nothing tested it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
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
/**
 * Two layouts are accepted for one target, and the documented one wins. That rule is how a stale
 * `native/target/release/win32-x64/` copy replaced a fresh build on every `npm run build:ptc`
 * without a word. Two candidates that differ are two builds, so the tool names both and stops.
 */
/** The `check` that follows `stage` reads a PE header, so the fixture has to carry a real one. */
function fakePe(tag) {
    const bytes = Buffer.alloc(0x80);
    bytes.write('MZ', 0, 'ascii');
    bytes.writeUInt32LE(0x40, 0x3c);
    bytes.writeUInt32LE(0x4550, 0x40);
    bytes.writeUInt16LE(0x8664, 0x44);
    bytes.write(tag, 0x46, 'ascii');
    return bytes;
}

function stageSandbox(layouts) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-stage-'));
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '0.0.0-test' }));
    for (const [name, bytes] of Object.entries(layouts)) {
        const file = path.join(root, 'input', name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, bytes);
    }
    return root;
}

function stage(root) {
    return spawnSync(process.execPath, [
        SCRIPT, 'stage', '--root', root, '--platform', 'win32-x64', '--input', path.join(root, 'input'),
    ], { cwd: ROOT, encoding: 'utf8' });
}

test('two builds that differ are refused instead of silently staging the documented one', () => {
    const root = stageSandbox({
        'win32-x64/dsh-ops-worker.exe': 'stale-build',
        'dsh-ops-worker.exe': 'fresh-build',
    });
    const result = stage(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Two builds match this target and they differ/u);
    assert.match(result.stderr, /Remove the one you did not build/u, 'the refusal says what to do');
    assert.equal(existsSync(path.join(root, 'runtime', 'win32-x64', 'dsh-ops-worker.exe')), false, 'nothing was staged');
});

test('two identical copies are one build, so staging proceeds', () => {
    const root = stageSandbox({
        'win32-x64/dsh-ops-worker.exe': fakePe('same-one'),
        'dsh-ops-worker.exe': fakePe('same-one'),
    });
    const result = stage(root);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(path.join(root, 'runtime', 'win32-x64', 'dsh-ops-worker.exe')), true);
});
