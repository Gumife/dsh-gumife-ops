/**
 * A test file that cannot fail is worse than no test: it is counted, it runs, it prints, and it
 * always reports success. Measured 2026-12-28: all 349 files either import `node:assert` (an
 * assertion throws), import `node:test` (the runner reports a failure), or exit non-zero
 * themselves. That held by habit rather than by check, which is what this asserts -- so adding a
 * file whose output is only `console.log` turns the delivery gate red instead of quietly adding a
 * suite that never objects.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIR = path.join(ROOT, 'test', 'local');

/** True when this file has a way to make its own process fail. */
export function canFail(text) {
    if (text.includes('node:assert') || text.includes('node:test')) return true;
    if (/process\.exitCode\s*=/u.test(text)) return true;
    // `process.exit(0)` is the success path, so it does not count as an outlet.
    return /process\.exit\(/u.test(text.replace(/process\.exit\(0\)/gu, ''));
}

test('every test file has a way to fail', () => {
    const files = fs.readdirSync(DIR).filter((name) => name.endsWith('.test.mjs'));
    const without = files.filter((name) => !canFail(fs.readFileSync(path.join(DIR, name), 'utf8')));
    assert.deepEqual(without, [], 'these files would pass while checking nothing: ' + without.join(', '));
    assert.ok(files.length > 300, 'the directory that holds the suites is the one being read');
});

test('the rule still rejects a file that only prints', () => {
    assert.equal(canFail("console.log('ok');"), false, 'a file that only prints cannot fail');
    assert.equal(canFail('process.exit(0);'), false, 'a success exit is not an outlet');
    assert.equal(canFail('process.exit(1);'), true);
    assert.equal(canFail('process.exitCode = failed;'), true);
    assert.equal(canFail("import assert from 'node:assert/strict';"), true);
    assert.equal(canFail("import test from 'node:test';"), true);
});
