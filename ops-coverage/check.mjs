import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

/** Check the coverage manifest against lib/ and print the audited totals. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const LIB = `${WS_REPO}/lib`;
const MANIFEST = `${WS_OPS}/manifest.csv`;
const LEDGER = `${WS_REPO}/docs/AUDIT-COVERAGE.md`;
const STATUS = new Set(['read', 'partial', 'unread']);
/** Physical line count: a last line with no trailing newline is still a line, and an empty file has none. */
const countLines = (text) => text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

const failures = [];
const actual = [];
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.js')) actual.push(p.slice(LIB.length + 1).replaceAll('\\', '/'));
  }
};
walk(LIB);
actual.sort();

const lines = readFileSync(MANIFEST, 'utf8').trim().split('\n');
if (lines[0] !== 'path,lines,status,basis') failures.push('header must be path,lines,status,basis');
const rows = new Map();
for (const line of lines.slice(1)) {
  const parts = line.split(',');
  if (parts.length < 4) { failures.push('short row: ' + line); continue; }
  const [path, count, status, ...rest] = parts;
  const basis = rest.join(',');
  if (rows.has(path)) failures.push('duplicate row: ' + path);
  if (!STATUS.has(status)) failures.push('unknown status ' + status + ' for ' + path);
  if (status === 'partial' && !/\d/.test(basis)) failures.push('partial row without a range: ' + path);
  if (status === 'unread' && basis.trim() === '') failures.push('unread row without a reason: ' + path);
  rows.set(path, { count: Number(count), status, basis });
}

for (const path of actual) {
  if (!rows.has(path)) { failures.push('missing from manifest: ' + path); continue; }
  // The count is what the totals and the audited share are computed from, so it is checked against the file, not trusted.
  const disk = countLines(readFileSync(join(LIB, path), 'utf8'));
  if (rows.get(path).count !== disk) failures.push(path + ': manifest says ' + rows.get(path).count + ' lines, file has ' + disk);
}
for (const path of rows.keys()) if (!actual.includes(path)) failures.push('stale manifest row: ' + path);

const ledger = readFileSync(LEDGER, 'utf8');
const unnamed = [...rows].filter(([p, r]) => r.status !== 'unread' && !ledger.includes(p) && !ledger.includes(p.split('/').pop().replace(/\.js$/, ''))).map(([p]) => p);

const tally = { read: 0, partial: 0, unread: 0 };
const byStatusLines = { read: 0, partial: 0, unread: 0 };
let total = 0;
for (const r of rows.values()) { tally[r.status] += 1; byStatusLines[r.status] += r.count; total += r.count; }

console.log('files', rows.size, 'lines', total);
for (const s of ['read', 'partial', 'unread']) console.log('  ' + s.padEnd(7), String(tally[s]).padStart(3), 'files', String(byStatusLines[s]).padStart(6), 'lines');
console.log('audited share', ((byStatusLines.read + byStatusLines.partial) / total * 100).toFixed(1) + '%');
console.log('claimed but not named in the ledger:', unnamed.length);
// A mention in the ledger is not a read. Print the range record beside it so the weaker
// number can never be quoted as coverage on its own (see the 235-round correction there).
try {
  const ranges = readFileSync(new URL('./js-ranges.csv', import.meta.url), 'utf8').trim().split('\n').slice(1);
  const full = ranges.filter(row => /,read,/.test(row)).length;
  console.log('range record:', full + ' read / ' + ranges.length + ' listed, of ' + rows.size + ' files');
} catch { console.log('range record: none'); }
if (unnamed.length) console.log('  ' + unnamed.slice(0, 8).join('\n  ') + (unnamed.length > 8 ? '\n  ...' : ''));
if (failures.length) { console.log('FAIL'); for (const f of failures) console.log('  ' + f); process.exitCode = 1; }
else console.log('PASS');