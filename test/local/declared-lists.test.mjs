/**
 * The runtime list is the source; the literal tuple in the sibling `.d.ts` is generated from it.
 * Before this, both copies were hand-maintained: removing the delivery gate needed an edit in each
 * of four places, and a missed one is invisible -- the runtime works and only the published types
 * are wrong (2026-12-30).
 *
 * The rule lives in `bin/gen-declared-lists.mjs` so there is one implementation, not two: this test
 * runs it in --check mode.
 */
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..', '..');

test('every declared tuple matches the runtime list it mirrors', () => {
    let output = '';
    try {
        output = execFileSync(process.execPath, [path.join(root, 'bin', 'gen-declared-lists.mjs'), '--check'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    }
    catch (error) {
        const stderr = error?.stderr === undefined ? '' : String(error.stderr);
        assert.fail('a declared list is stale; run node bin/gen-declared-lists.mjs\n' + stderr.trim());
    }
    assert.match(output, /declared lists match|is in step/);
});
