// The ledger gates are named three times: as files in ops-coverage/, in .githooks/pre-commit and
// in the CI workflow. A fourth gate added to only one list is a gate nobody runs -- and nothing
// would say so, because each list is internally consistent. This compares the three.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Never the machine's own path: the suite runs on a checkout that is somewhere else.
const ROOT = resolve(import.meta.dirname, '..', '..');

/** Every `ops-coverage/check*.mjs` as a bare gate name, sorted. */
export function gatesOnDisk(root = ROOT) {
    return readdirSync(join(root, 'ops-coverage'))
        .filter((name) => /^check.*\.mjs$/u.test(name))
        .map((name) => name.replace(/\.mjs$/u, ''))
        .sort();
}

/** The `for gate in ...` list in the pre-commit hook. */
export function gatesInHook(root = ROOT) {
    const text = readFileSync(join(root, '.githooks/pre-commit'), 'utf8');
    const match = text.match(/for gate in ([\w\s-]+);/u);
    assert.ok(match, 'the hook still names its gates in a for loop');
    return match[1].trim().split(/\s+/u).sort();
}

/** The `@('check', ...)` array in the CI workflow. */
export function gatesInCi(root = ROOT) {
    const text = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
    const match = text.match(/foreach \(\$gate in @\(([^)]*)\)\)/u);
    assert.ok(match, 'the workflow still names its gates in a foreach');
    return [...match[1].matchAll(/'([^']+)'/gu)].map((row) => row[1]).sort();
}

test('the three lists of ledger gates name the same gates', () => {
    const disk = gatesOnDisk();
    assert.ok(disk.length >= 4, 'the gate scripts are where this test looks, saw ' + disk.length);
    assert.deepEqual(gatesInHook(), disk, 'the pre-commit hook runs a different set than the files on disk');
    assert.deepEqual(gatesInCi(), disk, 'CI runs a different set than the files on disk');
});
