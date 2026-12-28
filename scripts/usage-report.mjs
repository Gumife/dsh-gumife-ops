#!/usr/bin/env node
/**
 * What the ledger says about how this session used the file tools.
 *
 * Read-only and outside every execution path: it never opens a file the tools would open, so it does
 * not belong behind the worker. Its only input is `usage.jsonl`, its only output is text.
 *
 *   node scripts/usage-report.mjs                 ordinary use only (probe rows excluded)
 *   node scripts/usage-report.mjs --include-probe measure everything
 *   node scripts/usage-report.mjs --since 2026-12-29
 */
import { dshHome } from '../lib/paths.js';
import { readUsage, usagePath, usageReport } from '../lib/kernel/tool-usage.js';

const argv = process.argv.slice(2);
const includeProbe = argv.includes('--include-probe');
const sinceIndex = argv.indexOf('--since');
const since = sinceIndex >= 0 ? argv[sinceIndex + 1] : undefined;

const file = usagePath(dshHome());
const rows = readUsage(file).filter((row) => (since ? String(row.ts ?? '') >= since : true));
const report = usageReport(rows, { includeProbe });

const pct = (value) => (value === null ? 'n/a' : `${Math.round(value * 100)}%`);
const num = (value) => (value === null ? 'n/a' : String(value));
console.log(`ledger ${file}`);
console.log(`window since ${since ?? '(everything)'}  |  rows ${report.calls}${includeProbe ? ' (probe included)' : ''}`);
console.log('');
console.log(`calls      ${report.calls}`);
console.log(`probe      ${report.probeCalls}  (measurement rows, ${includeProbe ? 'included' : 'excluded from the ratios'})`);
console.log(`reads      ${report.reads}   searches ${report.searches}   ratio ${num(report.readToSearchRatio)} reads per search`);
console.log(`repeated   ${pct(report.repeatRate)}`);
console.log(`paged      ${pct(report.pagedRate)} of reads needed another page`);
console.log(`outChars   p50 ${num(report.outChars.p50)}  p90 ${num(report.outChars.p90)}  max ${num(report.outChars.max)}`);
if (report.byApi.length) {
    console.log('by api');
    for (const row of report.byApi)
        console.log(`  ${row.api.padEnd(22)} ${row.calls}`);
}
if (report.readToSearchRatio !== null && report.readToSearchRatio >= 5)
    console.log('\nnote: reads outnumber searches 5:1 or more; locate before reading.');
