/**
 * Rewrite the two declared literal tuples from the runtime lists they describe.
 *
 * `FEATURES` and `COMPONENTS` each exist twice: the array in the module and a literal tuple in the
 * sibling `.d.ts`. Removing the delivery gate needed a hand edit in both copies of each list
 * (2026-12-30); a missed edit is invisible, because the runtime keeps working and only the
 * published types are wrong. The runtime array is the source; the tuple is generated from it.
 *
 * Usage: node bin/gen-declared-lists.mjs [--check]
 *   --check  report a stale tuple and exit 1 instead of writing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { COMPONENTS } from '../lib/components/defaults.js';
import { FEATURES } from '../lib/settings/merged.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CHECK = process.argv.includes('--check');
/** One target: the file, the exported name, and the runtime list it must mirror. */
const TARGETS = [
    { file: 'lib/settings/merged.d.ts', name: 'FEATURES', members: FEATURES },
    { file: 'lib/components/defaults.d.ts', name: 'COMPONENTS', members: COMPONENTS },
];
/** The exact declaration line for a list, in the repo's existing style. */
const render = (name, members) => 'export declare const ' + name + ': readonly [' + members.map((member) => JSON.stringify(member)).join(', ') + '];';
const pattern = (name) => new RegExp('^export declare const ' + name + ': readonly \\[[^\\]]*\\];$', 'mu');

let stale = 0;
for (const { file, name, members } of TARGETS) {
    const full = path.join(ROOT, file);
    const text = readFileSync(full, 'utf8');
    const match = pattern(name).exec(text);
    if (match === null) {
        console.error(file + ': no `' + name + '` declaration to rewrite');
        process.exitCode = 1;
        continue;
    }
    const next = render(name, members);
    if (match[0] === next) {
        console.log(name + ' is in step with ' + file);
        continue;
    }
    stale += 1;
    if (CHECK) {
        console.error(file + ': `' + name + '` is stale; run node bin/gen-declared-lists.mjs');
        process.exitCode = 1;
        continue;
    }
    writeFileSync(full, text.replace(match[0], next));
    console.log(name + ' rewritten in ' + file);
}
if (CHECK && stale === 0) console.log('declared lists match the runtime');
