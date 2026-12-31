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
 * The declared numbers are the exception: every figure `state-numbers` compares is derived from the
 * tree, so the correction is never a judgement -- it is the number the gate just printed, and asking
 * a person to retype it produces exactly the drift the gate exists to catch. That one is written and
 * the gate re-run, so a wrong value can only fail twice, never pass silently. The inventory table is
 * still a person's job: its answer is a judgement about what was read, not a count.
 *
 * Usage: node scripts/sync-all.mjs [--quiet]
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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

export function main() {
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

    const CHECKS = ['state-numbers', 'mutation-naked-accounted'];
    let declared = 0;
    for (const name of CHECKS) {
        const gateTest = () => spawnSync(process.execPath, ['--test', path.join(ROOT, 'test', 'local', name + '.test.mjs')], { cwd: ROOT, encoding: 'utf8' });
        let result = gateTest();
        if (result.status !== 0 && name === 'state-numbers') {
            const told = rewriteDeclared(result.stdout + result.stderr);
            if (told.length > 0) {
                result = gateTest();
                if (result.status === 0) console.log('  wrote ' + told.length + ' declared number(s) into docs/STATE.md: ' + told.join(', '));
            }
        }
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
        console.log('declared numbers still disagree with the tree: edit docs/VERIFICATION-INVENTORY.md by hand, then re-run');
        process.exit(1);
    }
    console.log('sync: every declared number matches the tree');
}

const INVOKED = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, 'sync-all.mjs');
if (INVOKED) main();


/**
 * Rewrite the `## 实测数字` block from the drift the gate just printed.
 *
 * The input is the gate's own assertion text -- "key: declared N, measured M" -- so the only way to
 * be wrong here is for the gate to be wrong, and the caller re-runs it to find out. Returns the keys
 * that changed; an empty list means the block did not carry them (the gate then fails as before).
 */
export function rewriteDeclared(driftText, docPath = path.join(ROOT, 'docs', 'STATE.md')) {
    const pairs = [...driftText.matchAll(/([a-z_]+): declared (\d+), measured (\d+)/g)].map((m) => [m[1], m[3]]);
    if (pairs.length === 0) return [];
    const wanted = new Map(pairs);
    const lines = readFileSync(docPath, 'utf8').split(String.fromCharCode(10));
    const heading = lines.findIndex((line) => line.startsWith('## 实测数字'));
    if (heading < 0) return [];
    const fence = lines.findIndex((line, i) => i > heading && line.trim() === '```');
    if (fence < 0) return [];
    const written = [];
    for (let i = fence + 1; i < lines.length && lines[i].trim() !== '```'; i += 1) {
        const key = lines[i].trim().split(/\s+/)[0];
        if (!wanted.has(key)) continue;
        lines[i] = key + ' ' + wanted.get(key);
        written.push(key);
    }
    if (written.length === 0) return [];
    writeFileSync(docPath, lines.join(String.fromCharCode(10)));
    return written;
}
