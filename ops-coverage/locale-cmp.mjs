import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

const m = await import(`${pathToFileURL(WS_REPO).href}/lib/client/locales.js`);
const en = Object.keys(m.en ?? {}), zh = Object.keys(m.zh ?? {});
const missingZh = en.filter(k => !zh.includes(k)), extraZh = zh.filter(k => !en.includes(k));
console.log('en', en.length, 'zh', zh.length);
console.log('missing in zh:', JSON.stringify(missingZh));
console.log('extra in zh:', JSON.stringify(extraZh));