import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const errs = await import(`${pathToFileURL(WS_REPO).href}/lib/kernel/errors.js`);
const codes = errs.ERROR_CODES;
const root = `${WS_REPO}/lib`;
const files = [];
const walk = (d) => { for (const e of readdirSync(d)) { const p = join(d, e); const s = statSync(p); if (s.isDirectory()) walk(p); else if (e.endsWith('.js')) files.push(p); } };
walk(root);
const text = new Map(files.map(f => [f, readFileSync(f, 'utf8')]));
const lonely = [], counts = [];
for (const c of codes) {
  let n = 0;
  for (const [f, t] of text) { if (f.endsWith('kernel/errors.js')) continue; const re = new RegExp("\\\\b" + c + "\\\\b", 'g'); n += (t.match(re) ?? []).length; }
  counts.push([c, n]);
  if (n === 0) lonely.push(c);
}
console.log('only in errors.js (no other lib/ mention):', lonely.join(', ') || '(none)');
console.log('thin (1-2 mentions):', counts.filter(([, n]) => n > 0 && n <= 2).map(([c, n]) => c + ':' + n).join(', '));