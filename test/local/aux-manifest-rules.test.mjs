// check-aux decides whether every other ledger can be trusted: it is the gate that says a claimed
// line count is the file's real count. Its rules used to live at module scope, so importing it ran
// against the real repository and none of them could be shown to fail. Here they are driven by
// inputs, one rule per case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { auxFailures, picked } from '../../ops-coverage/check-aux.mjs';

const manifest = (rows) => ['path,lines,status,basis', ...rows].join('\n') + '\n';

function verdict({ files = ['scripts/a.mjs'], rows, ledger = 'docs mention scripts/a.mjs here', texts = { 'scripts/a.mjs': 'x\n' } } = {}) {
    return auxFailures({
        files,
        manifestText: manifest(rows ?? ['scripts/a.mjs,1,read,read all 1 lines: one line']),
        ledgerText: ledger,
        exists: (file) => Object.hasOwn(texts, file),
        readFile: (file) => texts[file],
    });
}

test('a consistent manifest has nothing to report', () => {
    assert.deepEqual(verdict().failures, []);
});

test('a trailing newline is not a line, and a file without one is not shorter', () => {
    const withNewline = verdict({ texts: { 'scripts/a.mjs': 'a\nb\n' }, rows: ['scripts/a.mjs,2,read,read all 2 lines: two'] });
    const without = verdict({ texts: { 'scripts/a.mjs': 'a\nb' }, rows: ['scripts/a.mjs,2,read,read all 2 lines: two'] });
    const empty = verdict({ texts: { 'scripts/a.mjs': '' }, rows: ['scripts/a.mjs,0,read,read all 0 lines: none'] });
    assert.deepEqual(withNewline.failures, []);
    assert.deepEqual(without.failures, []);
    assert.deepEqual(empty.failures, [], 'an empty file is zero lines, not one');
});

test('a line count that disagrees with the file is named with both numbers', () => {
    const { failures } = verdict({ texts: { 'scripts/a.mjs': 'a\nb\nc\n' }, rows: ['scripts/a.mjs,2,read,read all 2 lines: two'] });
    assert.deepEqual(failures, ['scripts/a.mjs: ledger says 2 lines, file has 3']);
});

test('a duplicate row, an unknown status and a missing file are each reported', () => {
    const duplicate = verdict({ rows: ['scripts/a.mjs,1,read,read all 1 lines: one', 'scripts/a.mjs,1,read,read all 1 lines: one'] });
    assert.ok(duplicate.failures.includes('duplicate row: scripts/a.mjs'));
    const status = verdict({ rows: ['scripts/a.mjs,1,skimmed,read all 1 lines: one'] });
    assert.ok(status.failures.some((f) => f.startsWith('unknown status skimmed')));
    const gone = verdict({ rows: ['scripts/gone.mjs,1,read,read all 1 lines: one'] });
    assert.ok(gone.failures.includes('missing file: scripts/gone.mjs'));
});

test('a partial row has to name a range that fits inside the file', () => {
    const texts = { 'scripts/a.mjs': 'a\nb\nc\n' };
    const noRange = verdict({ texts, rows: ['scripts/a.mjs,3,partial,only the first half'] });
    assert.ok(noRange.failures.includes('scripts/a.mjs: partial without a read X-Y of N range'));
    const outside = verdict({ texts, rows: ['scripts/a.mjs,3,partial,read 1-9 of 3'] });
    assert.ok(outside.failures.some((f) => f.includes('outside 1-3')));
    const wrongTotal = verdict({ texts, rows: ['scripts/a.mjs,3,partial,read 1-2 of 9'] });
    assert.ok(wrongTotal.failures.some((f) => f.includes('range names total 9, file has 3')));
    assert.deepEqual(verdict({ texts, rows: ['scripts/a.mjs,3,partial,read 1-2 of 3'] }).failures, []);
});

test('a read row has to say how many lines were read', () => {
    const { failures } = verdict({ rows: ['scripts/a.mjs,1,read,looked at it'] });
    assert.deepEqual(failures, ['scripts/a.mjs: read row must state how many lines were read']);
});

test('the manifest and the tracked tree have to name the same files', () => {
    const extra = verdict({ files: ['scripts/a.mjs', 'scripts/b.mjs'], rows: ['scripts/a.mjs,1,read,read all 1 lines: one'], texts: { 'scripts/a.mjs': 'x\n', 'scripts/b.mjs': 'y\n' } });
    assert.ok(extra.failures.includes('missing from manifest: scripts/b.mjs'));
    const stale = verdict({ files: [], rows: ['scripts/a.mjs,1,read,read all 1 lines: one'] });
    assert.ok(stale.failures.includes('stale manifest row: scripts/a.mjs'));
});

test('a row nobody named in the ledger is counted, and unread rows are not', () => {
    const silent = verdict({ ledger: 'nothing here' });
    assert.equal(silent.unnamed.length, 1);
    assert.ok(silent.failures.some((f) => f.startsWith('claimed but not named in the ledger: 1')));
    const unread = verdict({ ledger: 'nothing here', rows: ['scripts/a.mjs,1,unread,not looked at'] });
    assert.deepEqual(unread.unnamed, [], 'an unread row claims nothing, so it needs no mention');
});

test('the ledger picks the files this gate is about, and nothing else', () => {
    assert.equal(picked('scripts/a.mjs'), true);
    assert.equal(picked('test/local/a.test.mjs'), true);
    assert.equal(picked('docs/AUDIT-COVERAGE.md'), false);
    assert.equal(picked('lib/a.js'), false, 'lib/ has its own ledger');
});
