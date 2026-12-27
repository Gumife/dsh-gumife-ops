import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

const m = await import(`${pathToFileURL(WS_REPO).href}/lib/kernel/tool-usage.js`);
const rows = [
  { api: 'a', status: 'completed' },
  { api: 'b', status: 'completed', ok: true },
  { api: 'c', status: 'partial_completion' },
  { api: 'd', status: 'planned' },
  { api: 'e', status: 'rejected' },
];
const s = m.summarizeUsage(rows);
for (const a of s.apis) console.log(a.api, 'ok=' + a.ok, 'partial=' + a.partial, 'failed=' + a.failed);