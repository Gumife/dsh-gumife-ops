// The ledger answers "how did this session use the file tools" only if two things hold: probe calls
// can be told apart from real use, and no ratio pretends to be a number when its denominator is absent.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { recordUsage, traceKind, usagePath, usageReport } from '../../lib/kernel/tool-usage.js';

const home = () => mkdtempSync(join(tmpdir(), 'usage-report-'));

test('the environment decides whether a call is a probe, and nothing else can', () => {
    assert.equal(traceKind({}), 'normal');
    assert.equal(traceKind({ DSH_OPS_TRACE: 'probe' }), 'probe');
    assert.equal(traceKind({ DSH_OPS_TRACE: 'anything else' }), 'normal', 'only the exact word counts');
});

// A caller that could label its own row would defeat the point: the party being measured must not
// choose the measurement. `trace` is written after the entry, so an entry carrying it loses.
test('an entry cannot claim to be ordinary use while the process is a probe', () => {
    const dir = home();
    recordUsage({ api: 'grep', trace: 'normal' }, { home: dir, env: { DSH_OPS_TRACE: 'probe' } });
    const row = JSON.parse(readFileSync(usagePath(dir), 'utf8').trim());
    assert.equal(row.trace, 'probe');
    rmSync(dir, { recursive: true, force: true });
});

test('probe rows are counted but kept out of the ratios', () => {
    const rows = [
        { api: 'inspect_local_file', outChars: 100, paged: true },
        { api: 'inspect_local_file', outChars: 300 },
        { api: 'grep' },
        { api: 'inspect_local_file', outChars: 9000, paged: true, trace: 'probe' },
    ];
    const report = usageReport(rows);
    assert.equal(report.calls, 3, 'the probe row is not ordinary use');
    assert.equal(report.probeCalls, 1, 'but it is still visible');
    assert.equal(report.reads, 2);
    assert.equal(report.searches, 1);
    assert.equal(report.readToSearchRatio, 2);
    assert.equal(report.pagedRate, 0.5);
    // Nearest-rank on the sorted values: with two rows, p50 takes the upper one. The point of the
    // case is that 9 000 is absent from all three numbers.
    assert.deepEqual(report.outChars, { p50: 300, p90: 300, max: 300 }, 'a 9 000-character probe must not move the quantiles');
});

// Zero reads and zero searches are different findings; a 0 would read as the first.
test('a ratio whose denominator is absent is null, not zero and not Infinity', () => {
    const report = usageReport([{ api: 'inspect_local_file', outChars: 10 }]);
    assert.equal(report.readToSearchRatio, null);
    assert.equal(report.pagedRate, 0);
    assert.deepEqual(report.outChars, { p50: 10, p90: 10, max: 10 });
});

test('an empty ledger reports zero calls instead of failing', () => {
    const report = usageReport([]);
    assert.equal(report.calls, 0);
    assert.deepEqual(report.outChars, { p50: null, p90: null, max: null });
});
