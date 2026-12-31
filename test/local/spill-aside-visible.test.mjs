/** A removal that failed after its rename left a file the inventory could no longer see. */
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { cacheInventory } from '../../lib/cli/cache-reclaim.js';
import { SPILL_DIR_PREFIX } from '../../lib/session-temp.js';

const hex = (c) => c.repeat(16);
const spillFile = (c) => 'spill-' + c.repeat(12) + '.json';

test('a spill removal that left its aside file stays visible to the inventory', () => {
    const tmpRoot = mkdtempSync(path.join(tmpdir(), 'spill-aside-'));
    const home = mkdtempSync(path.join(tmpdir(), 'spill-home-'));
    const directory = path.join(tmpRoot, SPILL_DIR_PREFIX + hex('a'));
    mkdirSync(directory, { recursive: true });
    const kept = path.join(directory, spillFile('b'));
    const aside = kept + '.reclaim-m1';
    writeFileSync(kept, 'x');
    writeFileSync(aside, 'x');

    const inventory = cacheInventory({ home, tmpRoot, now: Date.now() });
    // The inventory resolves the temp root, so compare names rather than the constructed paths.
    const spills = inventory.items.filter((item) => item.kind === 'spill-result').map((item) => path.basename(item.path));
    assert.ok(spills.includes(path.basename(kept)), 'the live file is counted: ' + JSON.stringify(spills));
    assert.ok(spills.includes(path.basename(aside)), 'a failed removal stays visible and retryable: ' + JSON.stringify(spills));
    // Visible is not enough: reclaiming the aside must delete it in place. Renaming it again would
    // add a second suffix, which the inventory pattern refuses to match -- visible this run, gone
    // from every later one.
    const asideItem = inventory.items.find((item) => path.basename(item.path) === path.basename(aside));
    assert.equal(asideItem?.aside, true, 'the aside is removed in place, never renamed twice: ' + JSON.stringify(asideItem));
});
