/**
 * The six documents a fresh session reads first are the ones that must not send it to a file
 * that is not there. A stale path in a living doc costs a whole round trip to disprove, which is
 * exactly what happened twice on 2026-12-27 (a ledger count and a gh config path).
 *
 * Prose counted, not files: a line that says a file is proposed or not yet built is not a claim,
 * so those lines are skipped rather than allowlisted.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const DOCS = ['README.md', 'docs/STATE.md', 'docs/DSH-0.4-LANDING.md', 'docs/DSH-0.4-OPTIMIZATION.md',
    'docs/VERIFICATION-INVENTORY.md', 'docs/MAINTENANCE.md'];
const PATHY = /^(?:lib|bin|scripts|test|native|docs|runtime|arch|ops-coverage|presets|prompts|locale|catalogs)\/[A-Za-z0-9._\/-]+\.(?:js|mjs|cjs|ts|rs|json|md|yml|yaml|sh|ps1|toml)$/;
const PROPOSAL = /未实施|拟建|尚未|规划|proposed|not yet/i;

test('every repository path a living document names exists', () => {
    const missing = [];
    let counted = 0;
    for (const rel of DOCS) {
        const text = readFileSync(join(root, rel), 'utf8');
        for (const line of text.split('\n')) {
            if (PROPOSAL.test(line)) continue;
            for (const match of line.matchAll(/`([^`]{3,120})`/g)) {
                const token = match[1].trim();
                if (!PATHY.test(token)) continue;
                counted += 1;
                if (!existsSync(join(root, token))) missing.push(rel + ' -> ' + token);
            }
        }
    }
    assert.ok(counted > 30, 'the scan itself must still find references, found ' + counted);
    assert.deepEqual(missing, [], 'stale paths in living docs: ' + missing.join(', '));
});
