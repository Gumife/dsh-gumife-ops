import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

const m = await import(`${pathToFileURL(WS_REPO).href}/lib/client/row-schema.js`);
const paths = m.GROUPS.flatMap(g => g.fields.map(f => f.path.join('.')));
console.log('groups:', m.GROUPS.map(g => g.id).join(' '));
console.log('field count:', paths.length);
for (const p of ['global.forceDefaultOpsPtc','tui.enabled','other.pwsh7Link']) console.log(p, '->', paths.includes(p) ? 'ON PAGE (unexpected)' : 'absent (as declared)');