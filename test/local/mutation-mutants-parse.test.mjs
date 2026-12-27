/**
 * A mutant that does not parse is caught by the module loader, not by an assertion: the test
 * file exits non-zero for a reason nobody wrote, and the harness records it as `caught`. Two
 * entries shipped that way -- one truncated an object literal, one wrote a descending range into
 * a character class -- so the evidence they produced was never about behaviour.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const { MUTATIONS } = await import('file://' + join(root, 'scripts', 'mutate-gates.mjs').replace(/\\/g, '/'));

test('every mutant still parses, so a red suite means an assertion fired', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mutant-parse-'));
    const broken = [];
    try {
        for (const item of MUTATIONS) {
            if (typeof item.find !== 'string' || !/\.(js|mjs)$/.test(item.file)) continue;
            const original = readFileSync(join(root, item.file), 'utf8');
            if (original.split(item.find).length - 1 !== 1) continue;
            const file = join(dir, item.id.replace(/[^A-Za-z0-9]/g, '_') + '.mjs');
            writeFileSync(file, original.replace(item.find, item.replace));
            try { execFileSync(process.execPath, ['--check', file], { stdio: 'ignore' }); }
            catch { broken.push(item.id); }
        }
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
    assert.deepEqual(broken, [], 'these mutants do not parse: ' + broken.join(', '));
});
