/**
 * The self-repair writes numbers a gate then re-checks, so the writer is only as good as the value it
 * writes. These tests fix the contract: it writes the number the gate measured, touches nothing else,
 * and refuses to guess when the block does not name the key. They use a temp file so a run can never
 * disturb docs/STATE.md that other tests read in parallel.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rewriteDeclared } from '../../scripts/sync-all.mjs';

const withDoc = (text) => {
    const dir = mkdtempSync(join(tmpdir(), 'state-block-'));
    const doc = join(dir, 'STATE.md');
    writeFileSync(doc, text);
    return { doc, dir };
};

test('rewriteDeclared writes the measured value the gate printed and leaves the rest alone', () => {
    const { doc, dir } = withDoc(['# state', '## 实测数字', '```', 'rust_lines 1', 'tracked_files 10', '```', 'tail'].join(String.fromCharCode(10)));
    try {
        const written = rewriteDeclared('update the block in docs/STATE.md: rust_lines: declared 1, measured 2', doc);
        assert.deepEqual(written, ['rust_lines']);
        assert.equal(readFileSync(doc, 'utf8'), ['# state', '## 实测数字', '```', 'rust_lines 2', 'tracked_files 10', '```', 'tail'].join(String.fromCharCode(10)));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rewriteDeclared refuses to touch the block when the gate did not name a key it carries', () => {
    const { doc, dir } = withDoc(['## 实测数字', '```', 'rust_lines 1', '```'].join(String.fromCharCode(10)));
    try {
        const before = readFileSync(doc, 'utf8');
        assert.deepEqual(rewriteDeclared('update the block in docs/STATE.md: mutations: declared 1, measured 2', doc), []);
        assert.equal(readFileSync(doc, 'utf8'), before);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
