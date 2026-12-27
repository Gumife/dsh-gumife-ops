import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

/** Check the JS read ledger against the files on disk: 'read' must cover every line, 'partial' must name its ranges. */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const HEADER = 'path,lines,status,ranges';

/** Physical line count: a last line with no trailing newline is still a line, and an empty file has none. */
export function countLines(text) {
  return text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

/** Pure check: `root` resolves ledger paths, `csvText` is the ledger. Returns rows and human-readable failures. */
export function checkLedger(root, csvText) {
  const failures = [];
  const lines = csvText.trim().split('\n');
  if (lines[0] !== HEADER) failures.push('header must be ' + HEADER);
  let rows = 0;
  for (const row of lines.slice(1)) {
    const [path, count, status, ranges] = row.split(',');
    rows += 1;
    if (!['read', 'partial'].includes(status)) failures.push('unknown status ' + status + ' for ' + path);
    const file = join(root, path);
    if (!existsSync(file)) { failures.push('missing file: ' + path); continue; }
    const actual = countLines(readFileSync(file, 'utf8'));
    if (Number(count) !== actual) failures.push(path + ': ledger says ' + count + ' lines, file has ' + actual);
    if (status === 'read') {
      if (ranges === 'unrecorded') { failures.push(path + ': a full read still has to name its range'); continue; }
      const covered = new Set();
      for (const span of ranges.split(';')) {
        const m = /^(\d+)-(\d+)$/.exec(span.trim());
        if (m === null) { failures.push(path + ': bad range ' + JSON.stringify(span)); continue; }
        for (let i = Number(m[1]); i <= Number(m[2]); i += 1) covered.add(i);
      }
      for (let i = 1; i <= actual; i += 1) if (!covered.has(i)) { failures.push(path + ': claims read but line ' + i + ' is not covered'); break; }
    }
    else {
      // A partial row must still name what was read: 'unrecorded' hides the gap and reads as if it were covered.
      if (!ranges || ranges === 'unrecorded') { failures.push(path + ': a partial row must name the ranges it read'); continue; }
      let spans = 0;
      for (const span of ranges.split(';')) {
        const m = /^(\d+)-(\d+)$/.exec(span.trim());
        if (m === null) { failures.push(path + ': bad range ' + JSON.stringify(span)); continue; }
        const [from, to] = [Number(m[1]), Number(m[2])];
        if (from < 1 || to < from || to > actual) { failures.push(path + ': range ' + span.trim() + ' outside 1-' + actual); continue; }
        spans += 1;
      }
      if (spans === 0) failures.push(path + ': partial names no usable range');
    }
  }
  return { rows, failures };
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1].replace(/\\/g, '/')).href) {
  const root = process.env.OPS_LEDGER_ROOT ?? `${WS_REPO}`;
  const csv = process.argv[2] ?? process.env.OPS_LEDGER_CSV ?? `${WS_OPS}/js-ranges.csv`;
  const { rows, failures } = checkLedger(root, readFileSync(csv, 'utf8'));
  console.log('rows', rows);
  if (failures.length) { for (const f of failures) console.log('FAIL ' + f); process.exitCode = 1; }
  else console.log('PASS');
}
