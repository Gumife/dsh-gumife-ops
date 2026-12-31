/**
 * The ratchet: a file dense enough to matter must either have a mutant or be named in
 * `ops-coverage/mutation-baseline.json`, per scope, and a baselined file must stay exactly as
 * untested as it was -- once a mutant covers it, its entry has to go.
 *
 * The scope list is the point of this version. The first ratchet only looked at `lib/`, which left
 * the gates themselves unguarded: `scripts/mutate-gates.mjs` (the harness),
 * `scripts/dsh-04-preflight.mjs`, `scripts/release.mjs` and `bin/native-runtime.mjs` all decide
 * things and none had a mutant. A blocking check that never proved it can fail is the exact risk
 * `docs/VERIFICATION-INVENTORY.md` names, so those scopes are now part of the same ledger -- and a
 * scope that is missing from the baseline is refused, so a new top-level directory cannot quietly
 * become an unguarded one.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MUTATIONS } from '../../scripts/mutate-gates.mjs';
import {
    BASELINE_PATH, GROWTH_ALLOWANCE, SCOPES, markerCount, scopeFiles,
} from '../../ops-coverage/mutation-baseline.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));

test('the baseline records the scopes and thresholds it was built with', () => {
    assert.deepEqual(baseline.thresholds, { ...SCOPES },
        'a baseline built at other thresholds would excuse files this test refuses');
    assert.equal(baseline.growthAllowance, GROWTH_ALLOWANCE, 'same for the growth allowance');
    assert.ok(Object.keys(baseline.files).length > 0, 'an empty baseline would mean the ratchet has never been run');
});


test('the CI step names no fixed count of mutations', () => {
    // The step's own prose said "on purpose 117 times" long after the table reached 418: a count
    // written into a comment is read by nobody and checked by nothing, so it drifts freely. The
    // step must describe the rule (one break per entry) rather than a number that ages.
    const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    const named = ci.match(/\b\d+ (?:times|mutations)\b/gu) ?? [];
    assert.deepEqual(named, [], 'a hardcoded count drifts; name the rule instead: ' + named.join(', '));
});

test('every scope the ratchet knows about is a directory that exists', () => {
    const gone = Object.keys(SCOPES).filter((scope) => !fs.existsSync(path.join(ROOT, scope)));
    assert.deepEqual(gone, [], 'a renamed directory would drop its files out of the ledger silently');
});

test('every dense file either has a mutant or is a recorded blind spot', () => {
    const covered = new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')));
    const violations = [];
    const seen = new Set();
    for (const [scope, threshold] of Object.entries(SCOPES)) {
        for (const file of scopeFiles(scope)) {
            seen.add(file);
            const marks = markerCount(fs.readFileSync(path.join(ROOT, file), 'utf8'));
            const recorded = baseline.files[file];
            if (marks < threshold) {
                if (recorded !== undefined) violations.push(`${file} dropped below the ${scope} threshold (${marks}); remove its baseline entry`);
                continue;
            }
            if (covered.has(file)) {
                if (recorded !== undefined) violations.push(`${file} now has a mutant; remove its baseline entry`);
                continue;
            }
            if (recorded === undefined) {
                violations.push(`${file} decides ${marks} things and no mutant names it; add one or record why it cannot be broken`);
                continue;
            }
            if (marks > recorded + GROWTH_ALLOWANCE) {
                violations.push(`${file} grew from ${recorded} to ${marks} markers without a mutant`);
            }
            // The same allowance, in the other direction: a file that shrank leaves the recorded
            // number above the tree, and every extra marker is room to grow before this gate speaks
            // again (2026-12-31 review).
            if (recorded - marks > GROWTH_ALLOWANCE) {
                violations.push(`${file} shrank from ${recorded} to ${marks} markers; lower the recorded number by hand`);
            }
        }
    }
    for (const file of Object.keys(baseline.files)) {
        if (!seen.has(file)) violations.push(`${file} is recorded but no scope contains it`);
    }
    assert.deepEqual(violations, [], 'the mutation baseline may shrink, never grow\n' + violations.join('\n'));
});

test('every file a mutant names is a file that exists', () => {
    const missing = [...new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')))]
        .filter((file) => !fs.existsSync(path.join(ROOT, file)));
    assert.deepEqual(missing, [], 'a mutant aimed at a file that is gone can never be caught');
});
