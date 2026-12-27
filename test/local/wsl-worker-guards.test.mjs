/**
 * The WSL bridge is a set of refusals, and every one of them has the same failure shape: the call
 * still answers, so a guard that quietly stops guarding looks like a working Windows read rather
 * than an error. These pin the refusals, using a temporary package root so the real provenance
 * check runs instead of being stubbed out.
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
const INNER = 's1:' + 'a'.repeat(64) + ':' + 'b'.repeat(64) + ':' + '12' + ':' + 'c'.repeat(64);

/** A package root whose Linux payload has a receipt that actually verifies. */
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
    request: { tool: 'read_files', args: { path: '//wsl.localhost/Ubuntu/home/me/a.txt' }, root: '//wsl.localhost/Ubuntu/home', ...over.request },
    budget: { timeoutMs: 5000, maxBytes: 4096, ...over.budget },
});

/** Nothing may reach the subprocess for a refused call. */
const noSpawn = () => { throw new Error('a refused WSL read must not spawn anything'); };

function call(root, over = {}) {
    const warnings = [];
    const result = tryWslRead(
        { spawn: noSpawn },
        over.file ?? packagedFile(root),
        over.envelope ?? envelope(over),
        root,
        new AbortController().signal,
        () => true,
        over.config ?? {},
        { packageRoot: root, env: { DSH_OPS_WSL_READS: '1', ...over.env }, platform: 'win32', warn: (m) => warnings.push(m), ...over.options },
    );
    return Promise.resolve(result).then((value) => ({ value, warnings }));
}

test('a call is only bridged when every precondition holds', async () => {
    const root = packageRoot();
    try {
        const ok = await call(root, { config: {} });
        assert.equal(ok.value.handled, false, 'this shape reaches the bridge at all, so the probes below mean something');
        for (const [what, over] of [
            ['a non-Windows host', { options: { platform: 'linux' } }],
            ['the opt-in flag missing', { env: { DSH_OPS_WSL_READS: '' } }],
            ['a tool outside the allowlist', { request: { tool: 'shell', args: { path: '/tmp/x' } } }],
            ['an explicitly selected worker', { config: { binaryPath: 'C:/elsewhere/worker.exe' } }],
            ['a worker named by environment', { env: { DSH_OPS_WORKER_BIN: 'C:/elsewhere/worker.exe' } }],
            ['a binary that is not the packaged one', { file: join(root, 'elsewhere', 'worker.exe') }],
        ]) {
            const { value } = await call(root, over);
            assert.equal(value.handled, false, what + ' must fall back rather than run');
        }
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a Windows cursor is never replayed against the WSL backend', async () => {
    const root = packageRoot();
    try {
        const windowsCursor = 's1:' + 'a'.repeat(64) + ':' + 'b'.repeat(64) + ':' + '7' + ':' + 'c'.repeat(64);
        const { value } = await call(root, { request: { args: { path: '//wsl.localhost/Ubuntu/a', continuation: windowsCursor } } });
        assert.equal(value.handled, false, 'the cursor names a Windows-held result, so it stays Windows');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a continuation with no WSL backend behind it reports stale, not a plain miss', async () => {
    const root = packageRoot();
    try {
        const pinned = wrapCursor(INNER, cursorIdentity('Ubuntu', 'digest'));
        const { value } = await call(root, { request: { root: 'C:/work', args: { path: 'C:/work/a.txt', continuation: pinned } } });
        assert.equal(value.value.error.code, 'SEARCH_STALE', 'a pinned continuation may not silently become an unhandled call');
        assert.equal(value.value.complete, false);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a refused payload is reported, and the fallback keeps the leftover budget', async () => {
    const root = packageRoot();
    try {
        unlinkSync(join(root, 'runtime', 'linux-x64', 'provenance.json'));
        const { value, warnings } = await call(root, {});
        assert.equal(value.handled, false, 'an unverified payload must not be executed');
        assert.equal(warnings.length, 1, 'a silent fallback reads as an ordinary Windows read');
        assert.match(warnings[0], /Linux payload failed verification/);
        assert.ok(value.remainingMs <= 5000, 'verification spent real time, so the fallback gets the remainder');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a version the receipt never accepted is refused too', async () => {
    const root = packageRoot();
    try {
        writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dsh-ops', version: '9.9.9-bumped' }));
        const { value, warnings } = await call(root, {});
        assert.equal(value.handled, false, 'a version bump must re-open the provenance question');
        assert.equal(warnings.length, 1);
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('a path in another distribution is not translated into this one', async () => {
    const root = packageRoot();
    try {
        const other = await call(root, { request: { args: { path: '//wsl.localhost/Debian/home/me/a.txt' } } });
        assert.equal(other.value.handled, false, 'translating it would land the read in the wrong root');
        const roots = await call(root, { request: { deny_roots: ['/etc/passwd'] } });
        assert.equal(roots.value.handled, false, 'a deny root that cannot be mapped cannot be honoured');
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});
