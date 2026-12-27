import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

/** Check the Rust manifest against native/ and print the audited totals. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = `${WS_REPO}/native`;
const MANIFEST = `${WS_OPS}/manifest-rust.csv`;
const LEDGER = `${WS_REPO}/docs/AUDIT-COVERAGE.md`;
const STATUS = new Set(['read', 'partial', 'unread']);

const failures = [];
const actual = [];
const walk = (d) => {
  for (const name of readdirSync(d)) {
    if (name === 'target') continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.rs')) actual.push(p.slice(ROOT.length + 1).replaceAll('\\', '/'));
  }
};
walk(ROOT);
actual.sort();

const lines = readFileSync(MANIFEST, 'utf8').trim().split('\n');
if (lines[0] !== 'path,lines,status,basis') failures.push('header must be path,lines,status,basis');
const rows = new Map();
for (const line of lines.slice(1)) {
  const [path, count, status, ...rest] = line.split(',');
  if (!STATUS.has(status)) failures.push('unknown status ' + status + ' for ' + path);
  if (status === 'partial' && !/\d/.test(rest.join(','))) failures.push('partial without range: ' + path);
  rows.set(path, { count: Number(count), status, basis: rest.join(',') });
}
for (const p of actual) if (!rows.has(p)) failures.push('missing: ' + p);
for (const p of rows.keys()) if (!actual.includes(p)) failures.push('stale: ' + p);

// Same assertion as the JS manifest: a file recorded as read or partial has to be named in the
// ledger, or the status is a claim with no evidence behind it. Rust needs a tighter rule than JS
// because `mod.rs`, `lib.rs` and `main.rs` repeat across crates, so a bare basename proves nothing.
const ledger = readFileSync(LEDGER, 'utf8');
const baseCount = new Map();
for (const p of actual) {
  const base = p.split('/').pop();
  baseCount.set(base, (baseCount.get(base) ?? 0) + 1);
}
const named = (p) => {
  if (ledger.includes(p)) return true;
  const tail = p.slice(p.indexOf('/src/') + 1);
  if (ledger.includes(tail)) return true;
  const base = p.split('/').pop();
  return baseCount.get(base) === 1 && ledger.includes(base);
};
const unnamed = [...rows].filter(([p, r]) => r.status !== 'unread' && !named(p)).map(([p]) => p);
// A printed count is not a guard. This used to be informational only, which is exactly how 33 of
// 35 recorded reads drifted out of the ledger unnoticed.
if (unnamed.length) failures.push('claimed but not named in the ledger: ' + unnamed.length + ' (' + unnamed.slice(0, 3).join(', ') + ')');
// Every recorded read states how much it covered. When it names a total, that total has to be the
// file's real length -- that is the one part of a read claim this script can actually falsify.
for (const [p, r] of rows) {
  if (r.status === 'unread') continue;
  const of = /of (\d+)/.exec(r.basis);
  const all = /read all (\d+)/.exec(r.basis);
  const claimed = of ? Number(of[1]) : (all ? Number(all[1]) : null);
  if (claimed === null) failures.push('basis states no line total: ' + p);
  else if (claimed !== r.count) failures.push('basis says ' + claimed + ' lines, file has ' + r.count + ': ' + p);
  if (all && Number(all[1]) > r.count) failures.push('claims more lines than the file has: ' + p);
}
// The count column itself has to match the file. Until this existed the basis and the
// count could agree with one another while both described a file that no longer had
// that many lines -- every number in this ledger went out unchecked.
for (const [p, r] of rows) {
  if (r.status === 'unread') continue;
  const text = readFileSync(path.join(ROOT, p), 'utf8');
  const disk = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (disk !== r.count) failures.push(p + ': ledger says ' + r.count + ' lines, file has ' + disk);
}

const tally = { read: 0, partial: 0, unread: 0 };
const byStatusLines = { read: 0, partial: 0, unread: 0 };
let total = 0;
for (const r of rows.values()) { tally[r.status] += 1; byStatusLines[r.status] += r.count; total += r.count; }
console.log('files', actual.length, 'lines', total);
for (const k of ['read', 'partial', 'unread']) console.log('  ' + k.padEnd(7), String(tally[k]).padStart(3), 'files', String(byStatusLines[k]).padStart(6), 'lines');
console.log('audited share', ((byStatusLines.read + byStatusLines.partial) / total * 100).toFixed(1) + '%');
console.log('claimed but not named in the ledger:', unnamed.length);
if (failures.length) { for (const f of failures) console.log('FAIL ' + f); process.exitCode = 1; }
else console.log('PASS');