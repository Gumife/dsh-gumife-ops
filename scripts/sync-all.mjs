#!/usr/bin/env node
/**
 * Run every mechanical sync the repository has, in the one order that works.
 *
 * Touching a file under `lib/` changes line counts in three ledgers, may change the architecture
 * graph, and leaves the published snapshot behind; touching docs changes a fourth. The order
 * matters -- the snapshot copies the ledgers, so refreshing it first copies the numbers that are
 * about to be corrected -- and getting it wrong is silent until a gate says otherwise. It cost
 * half an evening of red-green loops to learn that (2026-12-30).
 *
 * The numbers themselves still need a person: this prints what `state-numbers` and the inventory
 * table still disagree with, and exits non-zero until they are corrected. It does not write them.
 *
 * Usage: node scripts/sync-all.mjs [--quiet]
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const QUIET = process.argv.includes('--quiet');
/** The sync steps, in the only order that converges: numbers, ranges, graph, then the copies. */
const STEPS = [
    ['ledger line counts', 'ops-coverage/fix-ledgers.mjs', ['--apply']],
    ['read ranges', 'ops-coverage/sync-ranges.mjs', []],
    ['architecture graph', 'arch/scan.mjs', []],
    ['architecture document', 'arch/architecture.mjs', []],
    ['published snapshots', 'ops-coverage/sync-snapshots.mjs', []],
];

const run = (label, script, args) => {
    const result = spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: ROOT, encoding: 'utf8' });
    const output = (result.stdout + result.stderr).trim();
    const ok = result.status === 0;
    if (!QUIET || !ok) console.log((ok ? '  ok    ' : '  FAIL  ') + label + (output === '' ? '' : String.fromCharCode(10) + output.split(String.fromCharCode(10)).map((line) => '        ' + line).join(String.fromCharCode(10))));
    return ok;
};

// Each step reads what the previous one wrote, so running the rest after a failure means they all
// work from stale input; `sync-snapshots` is the bad one, because it copies the ledgers into docs/
// and those copies then look authoritative. Stop at the first failure rather than leave a tree that
// is half-updated and a message that says "stopped" about a loop that did not stop (2026-12-30).
for (const [label, script, args] of STEPS) {
    if (run(label, script, args))
        continue;
    console.error('sync stopped at "' + label + '": nothing after it ran, because each step reads what the previous one wrote')
    process.exit(1);
}
console.log('sync: the mechanical parts are in step');

/** The parts a person still owns: the declared numbers. Printed, never written. */
const CHECKS = ['state-numbers', 'mutation-naked-accounted'];
let declared = 0;
for (const name of CHECKS) {
    const result = spawnSync(process.execPath, ['--test', path.join(ROOT, 'test', 'local', name + '.test.mjs')], { cwd: ROOT, encoding: 'utf8' });
    if (result.status === 0) {
        if (!QUIET) console.log('  ok    ' + name);
        continue;
    }
    declared += 1;
    const text = result.stdout + result.stderr;
    const at = text.indexOf('AssertionError');
    console.log('  TODO  ' + name);
    console.log(at < 0 ? text.trim().split(String.fromCharCode(10)).slice(-6).join(String.fromCharCode(10)) : text.slice(at, at + 400).split(String.fromCharCode(10)).map((line) => '        ' + line.trim()).join(String.fromCharCode(10)));
}
if (declared > 0) {
    console.log('declared numbers still disagree with the tree: edit docs/STATE.md and docs/VERIFICATION-INVENTORY.md by hand, then re-run');
    process.exit(1);
}
console.log('sync: every declared number matches the tree');
