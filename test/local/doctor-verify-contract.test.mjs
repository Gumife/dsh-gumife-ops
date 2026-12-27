// verify.ps1 decides doctor from its exit code and then, on failure, greps the output for a line
// containing ' fail ' to name what broke. That second half is a contract between this renderer and
// a PowerShell one-liner: if the state label or the column layout changes, the parser silently
// falls back to 'the last three lines are the story' and the operator reads a summary instead of
// the failing check. Nothing asserted that contract before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { doctorExitCode, renderDoctor } from '../../lib/cli/doctor.js';

const here = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1');
const REPO = join(here, '..', '..');
const VERIFY = join(REPO, '..', 'verify.ps1');

/** The exact filter verify.ps1 applies, kept in one place so both sides age together. */
const FAIL_LINE = /\s+fail\s/iu;

const check = (id, state, detail = '') => ({ id, state, detail });
const report = (checks) => ({
    schema: 'dsh-ops/doctor@1',
    home: 'h',
    source: { state: 'none' },
    checks,
    summary: {
        ok: checks.filter((c) => c.state === 'ok').length,
        warn: checks.filter((c) => c.state === 'warn').length,
        fail: checks.filter((c) => c.state === 'fail').length,
        skip: checks.filter((c) => c.state === 'skip').length,
    },
});

test('the exit code is the only thing the acceptance script trusts first', () => {
    assert.equal(doctorExitCode(report([check('worker', 'ok')])), 0);
    assert.equal(doctorExitCode(report([check('worker', 'warn')])), 0, 'a warning is printed, not fatal');
    assert.equal(doctorExitCode(report([check('worker', 'fail')])), 1);
    assert.equal(doctorExitCode(report([check('a', 'ok'), check('b', 'fail'), check('c', 'fail')])), 1);
});

test('a failing check can be named by the filter, not just counted', () => {
    const text = renderDoctor(report([check('receipt', 'ok'), check('worker-binary', 'fail', 'sha256 does not match')]));
    const named = text.split('\n').filter((line) => FAIL_LINE.test(line));
    assert.ok(named.length > 0, 'no line matches the filter the acceptance script uses');
    assert.ok(
        named.some((line) => line.includes('worker-binary')),
        'the failing check id must survive the filter: the summary alone would tell the operator nothing about which one',
    );
});

test('a clean report never puts a check line through that filter', () => {
    const text = renderDoctor(report([check('receipt', 'ok'), check('worker-binary', 'warn', 'stale')]));
    const checkLines = text.split('\n').filter((line) => line.startsWith('  ') && !line.startsWith('  summary'));
    assert.deepEqual(checkLines.filter((line) => FAIL_LINE.test(line)), [], 'a passing check must not look like a failure');
});

test('the acceptance script still parses with the same filter this test asserts', { skip: !existsSync(VERIFY) }, () => {
    const ps = readFileSync(VERIFY, 'utf8');
    assert.ok(ps.includes('\\s+fail\\s'), 'verify.ps1 no longer greps for the pattern this file pins; update both');
    assert.ok(ps.includes('doctorExitCode') === false, 'sanity: the script reads an exit code, not this module');
    assert.match(ps, /dsh-ops\.mjs'?\s+doctor\s+--quick|doctor --quick/u, 'the quick scope is what the gate runs');
});
