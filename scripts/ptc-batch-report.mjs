#!/usr/bin/env node
/**
 * How much work each `run_code` call actually batched.
 *
 * The two tool surfaces this plugin publishes are separate: a Native call is one tool per step,
 * a PTC call is one `run_code` that may dispatch several. Which surface pays depends entirely on
 * how many tools a single program dispatches -- one tool per `run_code` is a Native call with a
 * wrapper, and three or more is the shape PTC was built for. This script measures that ratio from
 * the session archives, which record every dispatch with the `rootCallId` that caused it.
 *
 * Read-only: it opens session archives, never a file a tool would open, so it stays out of the
 * worker and out of the path policy. Its only output is text.
 *
 *   node scripts/ptc-batch-report.mjs                 newest 40 sessions in this workspace
 *   node scripts/ptc-batch-report.mjs --sessions 120  more samples
 *   node scripts/ptc-batch-report.mjs --dir <path>    an explicit workspace archive directory
 */
import { createReadStream, readdirSync, existsSync } from 'node:fs';
import { createZstdDecompress } from 'node:zlib';
import { createInterface } from 'node:readline';
import { basename, join } from 'node:path';
import { homedir } from 'node:os';

const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
    const at = argv.indexOf(name);
    return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
};
const limit = Number(argValue('--sessions', '40'));

/** DSH names an archive directory after the workspace root: ':' dropped, separators joined by '-'. */
const encode = (path) => path.replace(/:/gu, '').replace(/[\\/]+/gu, '-');

/** The archive may belong to a parent workspace, so match the longest directory name that prefixes this cwd. */
function defaultDir() {
    const sessions = join(homedir(), '.dsh', 'sessions');
    if (!existsSync(sessions)) return sessions;
    const target = encode(process.cwd());
    const match = readdirSync(sessions, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.startsWith('--') && entry.name.endsWith('--'))
        .map((entry) => entry.name)
        .filter((name) => target.startsWith(name.slice(2, -2)))
        .sort((a, b) => b.length - a.length)[0];
    return match ? join(sessions, match) : join(sessions, `--${target}--`);
}
const dir = argValue('--dir', defaultDir());
if (!existsSync(dir)) {
    console.log(`no session archive at ${dir}`);
    process.exit(0);
}

const ids = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
let scanned = 0;
let runCodes = 0;
let dispatches = 0;
const perRun = [];
/** Each assistant step re-sends the whole conversation: one extra round trip costs one more full input. */
const inputs = [];

for (const id of ids) {
    if (scanned >= limit) break;
    const sessionDir = join(dir, id);
    const archive = readdirSync(sessionDir).find((name) => name.endsWith('.zstd'));
    if (!archive) continue;
    const rl = createInterface({ input: createReadStream(join(sessionDir, archive)).pipe(createZstdDecompress()), crlfDelay: Infinity });
    const open = new Map();
    let local = 0;
    try {
        for await (const line of rl) {
            if (!line.trim()) continue;
            let event;
            try { event = JSON.parse(line); } catch { continue; }
            const data = event.data ?? {};
            if (event.type === 'tool/call' && data.name === 'run_code') { open.set(data.callId, 0); local += 1; }
            else if (event.type === 'tool/ptc-dispatch' && open.has(data.rootCallId)) open.set(data.rootCallId, open.get(data.rootCallId) + 1);
            else if (event.type === 'assistant/message' && data.usage && Number.isFinite(data.usage.inputTokens))
                inputs.push(data.usage.inputTokens + (data.usage.cacheReadTokens ?? 0));
        }
    }
    catch { continue; }
    if (local === 0) continue;
    scanned += 1;
    runCodes += local;
    for (const inner of open.values()) { perRun.push(inner); dispatches += inner; }
}

if (runCodes === 0) { console.log(`scanned ${scanned} sessions, no run_code calls`); process.exit(0); }
const empty = perRun.filter((n) => n === 0).length;
const used = perRun.filter((n) => n > 0);
const mean = used.length ? used.reduce((a, b) => a + b, 0) / used.length : 0;
const pct = (part) => `${Math.round((part * 100) / perRun.length)}%`;
console.log(`archives ${dir}`);
console.log(`sessions ${scanned} of ${ids.length}  |  run_code calls ${runCodes}  |  inner dispatches ${dispatches}`);
console.log('');
console.log(`steps saved   ${dispatches - runCodes >= 0 ? (dispatches / runCodes).toFixed(2) : 'n/a'} tools per run_code (1.00 means no batching)`);
console.log(`empty         ${empty} (${pct(empty)}) dispatched nothing -- pure computation`);
console.log(`mean batch    ${mean.toFixed(2)} tools per non-empty run_code, max ${Math.max(...perRun)}`);
const quantile = (values, p) => { if (!values.length) return null; const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]; };
const roundTrip = quantile(inputs, 0.5);
if (roundTrip !== null)
    console.log(`cost          ~${Math.round(roundTrip / 1000)}k tokens per extra round trip (p50 input over ${inputs.length} steps)`);
const bucket = (n) => (n === 0 ? '0' : n === 1 ? '1' : n <= 3 ? '2-3' : n <= 6 ? '4-6' : n <= 12 ? '7-12' : '13+');
const hist = new Map();
for (const n of perRun) hist.set(bucket(n), (hist.get(bucket(n)) ?? 0) + 1);
for (const key of ['0', '1', '2-3', '4-6', '7-12', '13+']) if (hist.get(key)) console.log(`  ${key.padEnd(5)} ${String(hist.get(key)).padStart(4)}  ${pct(hist.get(key))}`);
const singles = (hist.get('1') ?? 0) + (hist.get('0') ?? 0);
if (singles * 2 > perRun.length)
    console.log('\nnote: most run_code calls dispatch one tool or none. A single tool is cheaper as a Native call; batch three or more.');