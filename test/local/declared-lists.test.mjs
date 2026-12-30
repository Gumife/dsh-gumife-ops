/**
 * Every runtime list also exists as a literal tuple in its `.d.ts`, and nothing compared the two.
 * Removing the delivery gate needed a hand edit in each copy (2026-12-30): the JS array in one
 * file, the tuple in another. A missed edit is invisible -- the runtime keeps working and only the
 * published types are wrong.
 *
 * The check is deliberately about identity and order, not about meaning: whatever the two copies
 * say, they must say the same thing.
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { COMPONENTS } from '../../lib/components/defaults.js';
import { FEATURES } from '../../lib/settings/merged.js';

const root = path.resolve(import.meta.dirname, '..', '..');
/** Read the quoted members of `declare const NAME: readonly [ ... ]`. */
const declaredTuple = (file, name) => {
    const text = readFileSync(path.join(root, file), 'utf8');
    const match = new RegExp('export declare const ' + name + ': readonly \\[([^\\]]*)\\]', 'u').exec(text);
    assert.ok(match, 'no declared tuple for ' + name + ' in ' + file);
    return [...match[1].matchAll(/["']([^"']+)["']/gu)].map((entry) => entry[1]);
};

test('FEATURES matches its declared tuple', () => {
    assert.deepEqual([...FEATURES], declaredTuple('lib/settings/merged.d.ts', 'FEATURES'));
});

test('COMPONENTS matches its declared tuple', () => {
    assert.deepEqual([...COMPONENTS], declaredTuple('lib/components/defaults.d.ts', 'COMPONENTS'));
});
