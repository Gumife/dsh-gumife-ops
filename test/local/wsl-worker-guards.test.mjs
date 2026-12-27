/**
 * The WSL bridge is a set of refusals, and they all fail the same way: the call still answers, so a
 * guard that quietly stops guarding looks like an ordinary Windows read instead of an error.
 *
 * A first attempt asserted only `handled: false` while the fake subprocess threw. That was vacuous:
 * the bridge catches every preparation error into the same fallback, so a refused call and a call
 * that spawned and then broke are indistinguishable from the outside. What distinguishes them is
 * whether the subprocess was reached at all, which is what these assert -- plus one positive control
 * showing the fixture really does get that far.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tryWslRead } from '../../lib/execution/wsl-worker.js';
import { cursorIdentity, wrapCursor } from '../../lib/execution/wsl-paths.js';

const PAYLOAD = 'stand-in linux worker payload';
const VERSION = '0.0.0-test';
const WSL_ROOT = '//wsl.localhost/Ubuntu/home';
const INNER = 's1:' + 'a'.repeat(64) + ':' + 'b'.repeat(64) + ':12:' + 'c'.repeat(64);
const WINDOWS_CURSOR = 's1:' + 'd'.repeat(64) + ':' + 'e'.repeat(64) + ':7:' + 'f'.repeat(64);

/** A package root whose Linux payload carries a receipt that really verifies. */
function packageRoot(version = VERSION) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-ops-wsl-worker-'));
    const linux = join(root, 'runtime', 'linux-x64');
    mkdirSync(linux, { recursive: true });
    mkdirSync(join(root, 'runtime', 'win32-x64'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dsh-ops', version }));
    writeFileSync(join(linux, 'dsh-ops-worker'), PAYLOAD);
    writeFileSync(join(linux, 'provenance.json'), JSON.stringify({
        target: 'linux-x64',
        executable: 'dsh-ops-worker',
        sha256: createHash('sha256').update(PAYLOAD).digest('hex'),
        version,
    }));
    return root;
}

const packagedFile = (root) => join(root, 'runtime', 'win32-x64', 'dsh-ops-worker.exe');

const envelope = (over = {}) => ({
    request: { tool: 'read_files', args: { path: '//wsl.localhost/Ubuntu/home/me/a.txt' }, root: WSL_ROOT, ...over.request },
    budget: { timeoutMs: 5000, maxBytes: 4096 },
});

/** Records that the subprocess was reached; it never has to succeed for these assertions. */
function harness(root, over = {}) {
    const calls = [], warnings = [];
    const subprocess = { spawn: (spec) => { calls.push(spec.argv.join(' ')); throw new Error('spawned'); } };
    const result = tryWslRead(
        subprocess,
        over.file ?? packagedFile(root),
        envelope(over),
        root,
        new AbortController().signal,
        () => true,
        over.config ?? {},
        { packageRoot: root, env: { DSH_OPS_WSL_READS: '1', ...over.env }, platform: 'win32', warn: (m) => warnings.push(m), ...over.options },
    );
    return Promise.resolve(result).then((value) => ({ value, calls, warnings }));
}

test('the fixture reaches the subprocess, so the refusals below are not vacuous', async () => {
    const root = packageRoot();
    try {
        const { calls } = await harness(root);
        assert.ok(calls.length >= 1, 'an unmutated, fully valid call must reach the probe');
        assert.match(calls[0], /wslpath/, 'the first thing it asks for is the drive mapping');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a refused call never reaches the subprocess at all', async () => {
    const root = packageRoot();
    try {
        const cases = [
            ['a non-Windows host', { options: { platform: 'linux' } }],
            ['the opt-in flag missing', { env: { DSH_OPS_WSL_READS: '' } }],
            ['a tool outside the allowlist', { request: { tool: 'shell', args: { path: '//wsl.localhost/Ubuntu/home/a.txt' }, root: WSL_ROOT } }],
            ['an explicitly selected worker', { config: { binaryPath: 'C:/elsewhere/worker.exe' } }],
            ['a worker named by environment', { env: { DSH_OPS_WORKER_BIN: 'C:/elsewhere/worker.exe' } }],
            ['a binary that is not the packaged one', { file: join(root, 'elsewhere', 'worker.exe') }],
            ['a Windows cursor', { request: { args: { path: '//wsl.localhost/Ubuntu/home/a.txt', continuation: WINDOWS_CURSOR } } }],
            ['a target in another distribution', { request: { args: { path: '//wsl.localhost/Debian/home/a.txt' } } }],
            ['a deny root that cannot be mapped', { request: { deny_roots: ['/etc/passwd'] } }],
            ['a write root that cannot be mapped', { request: { write_roots: ['/var/tmp'] } }],
        ];
        for (const [what, over] of cases) {
            const { value, calls } = await harness(root, over);
            assert.equal(value.handled, false, what + ' must fall back rather than run');
            assert.equal(calls.length, 0, what + ' must be refused before anything is spawned');
        }
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a pinned continuation with no WSL backend behind it reports stale', async () => {
    const root = packageRoot();
    try {
        const pinned = wrapCursor(INNER, cursorIdentity('Ubuntu', 'digest'));
        const { value, calls } = await harness(root, { request: { root: 'C:/work', args: { path: 'C:/work/a.txt', continuation: pinned } } });
        assert.equal(value.value.error.code, 'SEARCH_STALE', 'a pinned continuation may not silently become an unhandled call');
        assert.equal(value.value.complete, false);
        assert.equal(calls.length, 0);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a continuation from another distribution reports stale rather than being reused', async () => {
    const root = packageRoot();
    try {
        const foreign = wrapCursor(INNER, cursorIdentity('Debian', 'digest'));
        const { value, calls } = await harness(root, { request: { args: { path: '//wsl.localhost/Ubuntu/home/a.txt', continuation: foreign } } });
        assert.equal(value.value.error.code, 'SEARCH_STALE', 'the cursor names another distribution or payload');
        assert.equal(calls.length, 0);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a refused payload is reported, and the fallback keeps the leftover budget', async () => {
    const root = packageRoot();
    try {
        unlinkSync(join(root, 'runtime', 'linux-x64', 'provenance.json'));
        const { value, warnings, calls } = await harness(root);
        assert.equal(value.handled, false, 'an unverified payload must not be executed');
        assert.equal(warnings.length, 1, 'a silent fallback reads as an ordinary Windows read');
        assert.match(warnings[0], /Linux payload failed verification/);
        assert.ok(value.remainingMs <= 5000, 'verification spent real time, so the fallback gets the remainder');
        assert.equal(calls.length, 0);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a version the receipt never accepted is refused too', async () => {
    const root = packageRoot();
    try {
        writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dsh-ops', version: '9.9.9-bumped' }));
        const { value, warnings } = await harness(root);
        assert.equal(value.handled, false, 'a version bump must re-open the provenance question');
        assert.equal(warnings.length, 1);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});
