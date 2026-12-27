import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

/** Check the auxiliary manifest against the tracked text files outside lib/ and native/*.rs. */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const REPO = `${WS_REPO}`;
const MANIFEST = `${WS_OPS}/manifest-aux.csv`;
const LEDGER = `${WS_REPO}/docs/AUDIT-COVERAGE.md`;
const STATUS = new Set(['read', 'partial', 'unread']);
const failures = [];
const files = execFileSync('git', ['-C', REPO, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean).sort();
const pick = (p) => (p.startsWith('test/') && /\.(mjs|py|sh)$/.test(p)) || (p.startsWith('bin/') && /\.(mjs|ps1|sh)$/.test(p)) || (p.startsWith('scripts/') && /\.(mjs|sh|ps1)$/.test(p)) || (p.startsWith('native/') && /\.(cpp|c|h|hpp|cc)$/.test(p)) || (p.startsWith('arch/') && /\.mjs$/.test(p));
const actual = files.filter(pick);
const lines = readFileSync(MANIFEST, 'utf8').trim().split('\n');
if (lines[0] !== 'path,lines,status,basis') failures.push('header must be path,lines,status,basis');
const rows = new Map();
for (const line of lines.slice(1)) {
  const [path, count, status, ...rest] = line.split(',');
  const basis = rest.join(',');
  if (rows.has(path)) failures.push('duplicate row: ' + path);
  if (!STATUS.has(status)) failures.push('unknown status ' + status + ' for ' + path);
  if (!existsSync(REPO + '/' + path)) { failures.push('missing file: ' + path); continue; }
  // A trailing newline is not an extra line, and a file that ends without one is not
  // shorter than it is. `split('\n').length - 1` gets the second case wrong, which is how
  // 74 rows here agreed with this script while disagreeing with the file.
  const text = readFileSync(REPO + '/' + path, 'utf8');
  const real = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (Number(count) !== real) failures.push(path + ': ledger says ' + count + ' lines, file has ' + real);
  if (status === 'partial') {
    const m = /read (\d+)-(\d+) of (\d+)/.exec(basis);
    if (!m) failures.push(path + ': partial without a read X-Y of N range');
    else {
      const [from, to, total] = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (from < 1 || to < from || to > real) failures.push(path + ': range ' + m[0] + ' outside 1-' + real);
      if (total !== real) failures.push(path + ': range names total ' + total + ', file has ' + real);
    }
  } else if (status === 'read') {
    if (!/read all \d+ lines|all \d+ lines/.test(basis)) failures.push(path + ': read row must state how many lines were read');
  }
  rows.set(path, { count: Number(count), status, basis });
}
for (const p of actual) if (!rows.has(p)) failures.push('missing from manifest: ' + p);
for (const p of rows.keys()) if (!actual.includes(p)) failures.push('stale manifest row: ' + p);
const ledger = readFileSync(LEDGER, 'utf8');
const baseCount = new Map();
for (const p of actual) { const b = p.split('/').pop(); baseCount.set(b, (baseCount.get(b) ?? 0) + 1); }
const named = (p) => { if (ledger.includes(p)) return true; const b = p.split('/').pop(); return baseCount.get(b) === 1 && ledger.includes(b); };
const unnamed = [...rows].filter(([p, r]) => r.status !== 'unread' && !named(p)).map(([p]) => p);
if (unnamed.length) failures.push('claimed but not named in the ledger: ' + unnamed.length + ' (' + unnamed.slice(0, 5).join(', ') + ')');
const tally = { read: 0, partial: 0, unread: 0 }, byLines = { read: 0, partial: 0, unread: 0 };
let total = 0;
for (const r of rows.values()) { tally[r.status] += 1; byLines[r.status] += r.count; total += r.count; }
console.log('files', rows.size, 'lines', total);
for (const s of ['read', 'partial', 'unread']) console.log('  ' + s.padEnd(7), String(tally[s]).padStart(3), 'files', String(byLines[s]).padStart(6), 'lines');
console.log('read share', (byLines.read / total * 100).toFixed(1) + '%');
console.log('claimed but not named in the ledger:', unnamed.length);
if (failures.length) { console.log('FAIL'); for (const f of failures.slice(0, 20)) console.log('  ' + f); process.exitCode = 1; } else console.log('PASS');