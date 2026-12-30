/**
 * This package is a fork: `lib/local/profile.js` carries the identity, the retired modes and
 * sections, and the preset policies that only make sense here. Generic code importing it is how a
 * fork quietly stops being separable -- when the delivery gate was removed, the seam was still
 * referenced from eleven modules and nobody could say which of those were supposed to (2026-12-30).
 *
 * The rule is a closed list, not a direction: these files may reach into the seam, and a new one
 * fails here so the decision is made on purpose. The generated client bundle is exempt because it
 * is baked from these sources.
 */
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..', '..');
/** Files that may import the fork seam, each for a stated reason. */
const ALLOWED = new Map([
    ['lib/index.js', 'the row entry: mounts every feature and needs the identity'],
    ['lib/config-updates.js', 'migrates this fork\u2019s own retired rows'],
    ['lib/profile-install.js', 'writes the profile entry named after the identity'],
    ['lib/settings/companion.js', 'the settings page is addressed by the identity'],
    ['lib/settings/legacy.js', 'reads rows this fork wrote before the merge'],
    ['lib/settings/merged.js', 'the merged shape drops the retired modes and sections'],
    ['lib/settings/runtime-contract.js', 'the runtime handshake names the row'],
    ['lib/settings/runtime-host.js', 'the host half of that handshake'],
    ['lib/presets/config.js', 'preset policies are this fork\u2019s'],
    ['lib/presets/defaults.js', 'the defaults omit the retired modes'],
    ['lib/presets/types.js', 'the preset type keeps and drops the same modes'],
    ['lib/components/defaults.js', 'the component list drops the retired components'],
    ['lib/client/row-form.js', 'the settings form offers only the switches this fork exposes'],
    ['lib/client/row-schema.js', 'the page fields are filtered by the same list'],
]);
const SEAM = /from\s+['"][^'"]*local\/profile\.js['"]/u;

const walk = (dir, out = []) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
};

test('only the declared modules import the fork seam', () => {
    const offenders = [];
    for (const file of walk(path.join(root, 'lib'))) {
        const rel = path.relative(root, file).split(path.sep).join('/');
        if (rel === 'lib/client.js') continue;
        if (!SEAM.test(readFileSync(file, 'utf8'))) continue;
        if (!ALLOWED.has(rel)) offenders.push(rel);
    }
    assert.deepEqual(offenders, [], 'these import lib/local/profile.js without being on the list: ' + offenders.join(', '));
});

test('the list does not keep modules that stopped importing the seam', () => {
    const stale = [];
    for (const rel of ALLOWED.keys()) {
        const file = path.join(root, rel);
        if (!statSync(file, { throwIfNoEntry: false })) { stale.push(rel + ' (missing)'); continue; }
        if (!SEAM.test(readFileSync(file, 'utf8'))) stale.push(rel);
    }
    assert.deepEqual(stale, [], 'these no longer import the seam, so the list is out of date: ' + stale.join(', '));
});
