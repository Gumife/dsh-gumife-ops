/**
 * The ratchet: a lib file dense enough to matter must either have a mutant or be named in
 * `ops-coverage/mutation-baseline.json`, and a baselined file must stay exactly as untested as it
 * was -- once a mutant covers it, its entry has to go.
 *
 * Every round of this work has started the same way: read the code, notice that a file with a lot
 * of decisions has no mutant, add one. That is a manual loop, so the same blind spot can return
 * silently. This turns it into a machine check -- the baseline may shrink, never grow, and a file
 * that gets substantially denser without gaining a mutant is refused too.
 *
 * The marker count is a heuristic, not a measurement of risk: it counts branches, throws and
 * comparisons. It is deliberately cheap and deliberately stated here, so a future reader can
 * argue with the threshold instead of wondering where 50 came from.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MUTATIONS } from '../../scripts/mutate-gates.mjs';
import {
    BASELINE_PATH, GROWTH_ALLOWANCE, THRESHOLD, libFiles, markerCount,
} from '../../ops-coverage/mutation-baseline.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));

test('the baseline records the threshold it was built with', () => {
    assert.equal(baseline.threshold, THRESHOLD, 'a baseline built at another threshold would excuse files this test refuses');
    assert.equal(baseline.growthAllowance, GROWTH_ALLOWANCE, 'same for the growth allowance');
    assert.ok(Object.keys(baseline.files).length > 0, 'an empty baseline would mean the ratchet has never been run');
});

test('every dense lib file either has a mutant or is a recorded blind spot', () => {
    const covered = new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')));
    const violations = [];
    for (const file of libFiles()) {
        const marks = markerCount(fs.readFileSync(path.join(ROOT, file), 'utf8'));
        const recorded = baseline.files[file];
        if (marks < THRESHOLD) {
            if (recorded !== undefined) violations.push(`${file} dropped below the threshold (${marks}); remove its baseline entry`);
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
    }
    for (const file of Object.keys(baseline.files)) {
        if (!fs.existsSync(path.join(ROOT, file))) violations.push(`${file} is recorded but no longer exists`);
    }
    assert.deepEqual(violations, [], 'the mutation baseline may shrink, never grow\n' + violations.join('\n'));
});

test('every file a mutant names is a file that exists', () => {
    const missing = [...new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')))]
        .filter((file) => !fs.existsSync(path.join(ROOT, file)));
    assert.deepEqual(missing, [], 'a mutant aimed at a file that is gone can never be caught');
});
