import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

import { readFileSync, writeFileSync } from 'node:fs';
const MAP = `${WS_OPS}/build-rust.mjs`;
const CSV = `${WS_OPS}/manifest-rust.csv`;
const LEDGER = `${WS_REPO}/docs/AUDIT-COVERAGE.md`;
const MARK = '## 未覆盖（诚实清单）';
const HEAD = '## Rust 已读记录（可由 build-rust.mjs 机械重建）';
const text = readFileSync(MAP, 'utf8');
const actual = new Map();
for (const row of readFileSync(CSV, 'utf8').trim().split('\n').slice(1)) { const [p, n] = row.split(','); actual.set(p, Number(n)); }
// A basis may contain an escaped apostrophe; a plain [^']* would end the match early and drop
// the whole row from the table, which is how a named file silently becomes "claimed but not named".
const re = /'((?:[^'\\]|\\.)+\.rs)': \['(read|partial)', '((?:[^'\\]|\\.)*)'\]/g;
const unescape = (text) => text.replaceAll("\\'", "'").replaceAll('\\\\', '\\');
const rows = [];
let m;
while ((m = re.exec(text))) rows.push({ path: m[1], status: m[2], basis: unescape(m[3]).replaceAll('|', '/'), lines: actual.get(m[1]) });
rows.sort((a, b) => a.path.localeCompare(b.path));
const head = [HEAD, '', '每一行都写明**读了哪些行**与**文件实际行数**。`partial` 表示只读到所列范围。本表由 `ops-coverage/gen-rust-ledger.mjs` 从映射表重建，不要手改。', '', '| 文件 | 行数 | 状态 | 依据 |', '|---|---|---|---|'];
const body = rows.map((r) => '| `' + r.path + '` | ' + (r.lines ?? '?') + ' | ' + r.status + ' | ' + r.basis + ' |');
let ledger = readFileSync(LEDGER, 'utf8');
const from = ledger.indexOf(HEAD);
if (from !== -1) {
  // An absent MARK used to make indexOf return -1 and slice(-1) keep a single character: the
  // generated block then replaced the rest of the document. Fall back to the next heading, then EOF.
  const next = ledger.slice(from + HEAD.length).search(/^## /m);
  const to = next === -1 ? ledger.length : from + HEAD.length + next;
  ledger = ledger.slice(0, from) + [...head, ...body, ''].join('\n') + '\n' + ledger.slice(to);
} else {
  ledger = ledger.replace(MARK, [...head, ...body, ''].join('\n') + '\n' + MARK);
}
writeFileSync(LEDGER, ledger);
console.log('rows', rows.length);
