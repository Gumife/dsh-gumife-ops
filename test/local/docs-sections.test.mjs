/**
 * The configuration reference is written by hand and the section list is code. When the delivery
 * gate was removed, both language versions kept its rows and its prose section, and nothing noticed:
 * the docs described a switch that no longer existed (2026-12-30).
 *
 * Two directions, each cheap: every feature the resolver accepts must be documented, and every
 * section a doc's tables name must still be one. Prose is not parsed -- a sentence may legitimately
 * mention a removed section -- only table keys, which is where the rows live.
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { FEATURES } from '../../lib/settings/merged.js';

const root = path.resolve(import.meta.dirname, '..', '..');
const DOCS = ['docs/配置参考.md', 'docs/configuration-reference.md'];
/**
 * Keys that are documented alongside the feature sections without being one: the structural
 * sections, and the retired multi-row layout whose rows the docs keep so an old profile can be read.
 */
const STRUCTURAL = ['global', 'presets', 'other'];
const RETIRED_ROWS = ['profile', 'files', 'residentTools', 'shell', 'hideOfficial', 'background'];
const sections = new Set([...FEATURES, ...STRUCTURAL, ...RETIRED_ROWS]);

for (const doc of DOCS) {
    const text = readFileSync(path.join(root, doc), 'utf8');

    test(doc + ': every feature the resolver accepts is documented', () => {
        const missing = FEATURES.filter((name) => !new RegExp('`' + name + '(?:`|\\.)').test(text) && !new RegExp('`' + name.replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase()) + '\\.').test(text));
        assert.deepEqual(missing, [], 'these sections exist but ' + doc + ' never names them: ' + missing.join(', '));
    });

    test(doc + ': every table key names a section that still exists', () => {
        const rows = text.split(String.fromCharCode(10)).filter((line) => line.startsWith('| `'));
        const stale = [];
        for (const row of rows) {
            const key = /^\| `([A-Za-z][A-Za-z.-]*)/u.exec(row);
            if (key === null) continue;
            // A row may document a single knob (`hidePwsh`); only `section.key` names a section.
            if (!key[1].includes('.')) continue;
            const section = key[1].split('.')[0];
            // `downloadGuard` is the camelCase key the docs use for the `download-guard` section.
            const known = sections.has(section) || sections.has(section.replace(/[A-Z]/gu, (letter) => '-' + letter.toLowerCase()));
            if (!known) stale.push(section);
        }
        assert.deepEqual([...new Set(stale)], [], doc + ' documents sections that no longer exist: ' + [...new Set(stale)].join(', '));
    });
}
