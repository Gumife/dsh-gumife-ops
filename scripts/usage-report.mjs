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
// A total is the one number that cannot be read correctly on its own: one extreme day moves it
// and the movement looks like "how things are". The daily rows, and which day carries the total,
// are printed so the reader is not asked to remember that.
const daily = new Map();
for (const row of rows) {
    if (!includeProbe && row.trace === 'probe') continue;
    const day = String(row.ts ?? '').slice(0, 10);
    if (!day) continue;
    const entry = daily.get(day) ?? { reads: 0, searches: 0 };
    if (row.api === 'inspect_local_file' || row.api === 'read_files') entry.reads += 1;
    else if (row.api === 'grep') entry.searches += 1;
    daily.set(day, entry);
}
if (daily.size) {
    const days = [...daily.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    console.log('by day (reads / searches / ratio)');
    let heaviest = days[0];
    for (const [day, entry] of days) {
        const volume = entry.reads + entry.searches;
        if (volume > heaviest[1].reads + heaviest[1].searches) heaviest = [day, entry];
        const ratio = entry.searches ? (entry.reads / entry.searches).toFixed(2) : 'n/a';
        console.log(`  ${day}  ${String(entry.reads).padStart(5)} / ${String(entry.searches).padStart(4)}  ${String(ratio).padStart(6)}`);
    }
    const recent = days.slice(-3);
    const recentReads = recent.reduce((sum, [, e]) => sum + e.reads, 0);
    const recentSearches = recent.reduce((sum, [, e]) => sum + e.searches, 0);
    const recentRatio = recentSearches ? (recentReads / recentSearches).toFixed(2) : 'n/a';
    console.log('');
    console.log(`recent     last ${recent.length} days: ${recentReads} reads / ${recentSearches} searches = ${recentRatio}`);
    const heaviestRatio = heaviest[1].searches ? (heaviest[1].reads / heaviest[1].searches).toFixed(2) : 'n/a';
    console.log(`heaviest   ${heaviest[0]}: ${heaviest[1].reads + heaviest[1].searches} calls, ratio ${heaviestRatio} -- it is what moves the total`);
    if (recentRatio !== 'n/a' && report.readToSearchRatio !== null && report.readToSearchRatio > Number(recentRatio) * 2)
        console.log('note: the overall ratio is more than twice the recent one; read the recent row, not the total.');
}
if (report.byApi.length) {
    console.log('by api');
    for (const row of report.byApi)
        console.log(`  ${row.api.padEnd(22)} ${row.calls}`);
}
if (report.readToSearchRatio !== null && report.readToSearchRatio >= 5)
    console.log('\nnote: reads outnumber searches 5:1 or more; locate before reading.');
