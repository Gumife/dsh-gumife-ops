/**
 * Two questions, both asked by a gate rather than by memory: *which* dense files have no mutant,
 * and *why* each one is still that way. The second question is the one that gets skipped -- a bare
 * file list rots into a bookmark, and the next reader cannot tell whether it was judged or merely
 * forgotten. So every debt entry carries its reason, and the list may only shrink.
 *
 * A file that is structurally untestable belongs in `docs/VERIFICATION-INVENTORY.md` with the
 * obstacle named; a file that could be covered belongs here with the reason it still is not.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const MIN_REASON = 16;

/** Dense, uncovered, and coverable: each entry is a task, and the reason says why it still is one. */
const DEBT = Object.freeze([
    { file: 'lib/niubash/runtime.js', why: 'Decides when the prepared niubash runtime counts as ready; wrong here looks like tools that exist and fail on every call.' },
    { file: 'lib/presets/ops-ptc/register.js', why: 'Registers the PTC preset, so a wrong decision changes which tools the model is offered with no error.' },
    { file: 'lib/publication/providers.js', why: 'Chooses which publication provider wins per capability name; a wrong pick publishes a tool twice or not at all.' },
    { file: 'lib/publication/reentry.js', why: 'Retries a refused publication with backoff; the failure mode is a tool that stays unpublished after a transient refusal.' },
]);

const debtFiles = () => DEBT.map((entry) => entry.file);

function nakedFiles() {
    const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'ops-coverage', 'mutation-baseline.json'), 'utf8'));
    const raw = baseline.naked ?? baseline.files ?? [];
    const rows = Array.isArray(raw) ? raw : Object.entries(raw).map(([file]) => ({ file }));
    return rows.map((row) => row.file ?? row[0]).filter((file) => typeof file === 'string');
}

test('every uncovered dense file is either documented as untestable or listed as debt', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const unaccounted = nakedFiles().filter((file) => !inventory.includes(file) && !debtFiles().includes(file));
    assert.deepEqual(unaccounted, [], 'name these in VERIFICATION-INVENTORY.md with a reason, or cover them: ' + unaccounted.join(', '));
});

test('the debt list only shrinks: every entry still has no mutant', () => {
    const naked = new Set(nakedFiles());
    const stale = debtFiles().filter((file) => !naked.has(file));
    assert.deepEqual(stale, [], 'these are covered or gone now; remove them from DEBT: ' + stale.join(', '));
});

test('every debt entry says why it is still debt', () => {
    const thin = DEBT.filter((entry) => typeof entry.why !== 'string' || entry.why.trim().length < MIN_REASON);
    assert.deepEqual(thin.map((entry) => entry.file), [],
        'a file name alone is a bookmark, not a judgement; write the reason in DEBT: ' + thin.map((entry) => entry.file).join(', '));
});

test('a documented file is documented with a reason, not just a name', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    for (const file of nakedFiles()) {
        if (debtFiles().includes(file)) continue;
        const at = inventory.indexOf(file);
        assert.notEqual(at, -1, file + ' must be named in the inventory');
        const row = inventory.slice(Math.max(0, inventory.lastIndexOf('\n', at)), inventory.indexOf('\n', at));
        assert.ok(row.length > file.length + 12, file + ' is named without a reason: ' + row.trim());
    }
});
