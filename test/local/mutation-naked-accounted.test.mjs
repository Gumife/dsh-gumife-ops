/**
 * Every dense file without a mutant is either structurally untestable -- and then it is named in
 * `docs/VERIFICATION-INVENTORY.md` -- or it is real debt, and then it appears in this file. There
 * is no third state: a file that is simply forgotten looks exactly like a file that was judged,
 * so the judgement has to be written down somewhere a gate can read.
 *
 * The list below may only shrink. Adding an entry is a decision, not a bookmark: name the file in
 * the inventory with the reason it cannot be tested, or cover it with a mutant.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** Files that are dense, uncovered, and *could* be covered -- each one a task, not a verdict. */
const DEBT = Object.freeze([
    'lib/integration/diagnostics.js',
    'lib/niubash/runtime.js',
    'lib/official-tool-hiding.js',
    'lib/presets/ops-ptc/register.js',
    'lib/publication/providers.js',
    'lib/publication/reentry.js',
    'scripts/release.mjs',
    'bin/native-runtime.mjs',
]);

function nakedFiles() {
    const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'ops-coverage', 'mutation-baseline.json'), 'utf8'));
    const raw = baseline.naked ?? baseline.files ?? [];
    const rows = Array.isArray(raw) ? raw : Object.entries(raw).map(([file]) => ({ file }));
    return rows.map((row) => row.file ?? row[0]).filter((file) => typeof file === 'string');
}

test('every uncovered dense file is either documented as untestable or listed as debt', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const unaccounted = nakedFiles().filter((file) => !inventory.includes(file) && !DEBT.includes(file));
    assert.deepEqual(unaccounted, [], 'name these in VERIFICATION-INVENTORY.md with a reason, or cover them: ' + unaccounted.join(', '));
});

test('the debt list only shrinks: every entry still has no mutant', () => {
    const naked = new Set(nakedFiles());
    const stale = DEBT.filter((file) => !naked.has(file));
    assert.deepEqual(stale, [], 'these are covered or gone now; remove them from DEBT: ' + stale.join(', '));
});

test('a documented file is documented with a reason, not just a name', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const naked = nakedFiles();
    for (const file of naked) {
        if (DEBT.includes(file)) continue;
        const at = inventory.indexOf(file);
        assert.notEqual(at, -1, file + ' must be named in the inventory');
        const row = inventory.slice(Math.max(0, inventory.lastIndexOf('\n', at)), inventory.indexOf('\n', at));
        assert.ok(row.length > file.length + 12, file + ' is named without a reason: ' + row.trim());
    }
});
