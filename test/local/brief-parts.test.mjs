/**
 * The brief prints two readings that are easy to get subtly wrong: how old the suite stamp is, and
 * whether the acceptance script exists beside the checkout. Both were only ever observed against
 * this machine, so a wrong path or a wrong parse would have looked right here and wrong elsewhere.
 * This runs the real script as a child against a temporary tree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dirname, '..', '..', 'scripts', 'session-brief.mjs');

function run(root, workspace) {
    return execFileSync(process.execPath, [script], {
        encoding: 'utf8',
        env: { ...process.env, DSH_OPS_BRIEF_ROOT: root, DSH_OPS_BRIEF_WORKSPACE: workspace },
    });
}

function tree({ stamp, verify }) {
    const base = mkdtempSync(join(tmpdir(), 'dsh-ops-brief-'));
    const root = join(base, 'checkout');
    const workspace = join(base, 'workspace');
    mkdirSync(join(root, 'native', 'target'), { recursive: true });
    mkdirSync(workspace, { recursive: true });
    if (stamp !== undefined) writeFileSync(join(root, 'native', 'target', 'verify-suite.stamp.json'), stamp);
    if (verify !== undefined) writeFileSync(join(workspace, verify), '');
    return { base, root, workspace };
}

test('a checkout with no stamp says so, and no sibling script is reported as absent', () => {
    const { base, root, workspace } = tree({});
    try {
        const out = run(root, workspace);
        assert.match(out, /suite stamp\s+none -- the suite has not run in this checkout/);
        assert.match(out, /workspace gate\s+absent -- this clone has the repository gates only/);
    }
    finally { rmSync(base, { recursive: true, force: true }); }
});

test('a stamp is reported by key and time, and a sibling script by name', () => {
    // Two-space indent on purpose: that is the shape the suite writes, and a compact blob would
    // exercise a different parser than production uses.
    const stamp = JSON.stringify({ key: 'abcdef0123456789', files: 3, at: '2026-12-27T10:00:00.000Z' }, null, 2);
    const { base, root, workspace } = tree({ stamp, verify: 'verify.sh' });
    try {
        const out = run(root, workspace);
        assert.match(out, /suite stamp\s+abcdef01 written 2026-12-27T10:00:00\.000Z/);
        assert.match(out, /workspace gate\s+verify\.sh beside the checkout/);
    }
    finally { rmSync(base, { recursive: true, force: true }); }
});

test('the ledger line reports a failing gate instead of a count', () => {
    const base = mkdtempSync(join(tmpdir(), 'dsh-ops-brief-gates-'));
    const root = join(base, 'checkout');
    const workspace = join(base, 'workspace');
    const gateDir = join(root, 'ops-coverage');
    mkdirSync(gateDir, { recursive: true });
    mkdirSync(workspace, { recursive: true });
    try {
        for (const gate of ['check', 'check-js-ranges', 'check-rust', 'check-aux']) writeFileSync(join(gateDir, gate + '.mjs'), 'process.exit(0);');
        assert.match(run(root, workspace), /ledger gates\s+4 of 4 pass/, 'all four green reads as a count');
        writeFileSync(join(gateDir, 'check.mjs'), 'process.exit(1);');
        assert.match(run(root, workspace), /ledger gates\s+FAILED: check/, 'one red names the gate, not just a number');
    }
    finally { rmSync(base, { recursive: true, force: true }); }
});

