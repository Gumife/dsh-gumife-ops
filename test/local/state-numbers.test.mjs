/**
 * Numbers in a document rot the moment nobody re-reads them: README still claimed 786 files and
 * 1302 assertions while the tree had 832 files and 304 test files. So the numbers live in one
 * block in docs/STATE.md and this recomputes them from the gates themselves.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const state = readFileSync(join(root, 'docs', 'STATE.md'), 'utf8');
const block = (state.split('## 实测数字')[1] || '').split('```')[1] || '';
const declared = new Map(block.split('\n').filter(Boolean).map((line) => {
    const [key, value] = line.trim().split(/\s+/);
    return [key, Number(value)];
}));

const gate = (name) => {
    const out = execFileSync(process.execPath, [join(root, 'ops-coverage', name + '.mjs')], { cwd: root, encoding: 'utf8' });
    const m = /files (\d+) lines (\d+)/.exec(out);
    if (!m) throw new Error('cannot read totals from ' + name);
    return { files: Number(m[1]), lines: Number(m[2]) };
};
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
// Read once: the row below counts how many distinct files the mutations reach, which is the number
// the guidance in STATE.md used to restate by hand and had already fallen two files behind.
const mutationSource = readFileSync(join(root, 'scripts', 'mutate-gates.mjs'), 'utf8');

test('the declared numbers are the numbers the gates report', () => {
    assert.ok(declared.size >= 10, 'the block must list every measured number, found ' + declared.size);
    const js = gate('check');
    const rust = gate('check-rust');
    const aux = gate('check-aux');
    const measured = {
        js_files: js.files, js_lines: js.lines,
        rust_files: rust.files, rust_lines: rust.lines,
        aux_files: aux.files, aux_lines: aux.lines,
        mutations: (mutationSource.match(/^\s{8}id: ['"]/gm) || []).length,
        mutated_files: new Set([...mutationSource.matchAll(/^\s{8}file: ['"]([^'"]+)['"]/gm)].map((m) => m[1])).size,
        test_files: readdirSync(join(root, 'test', 'local')).filter((n) => n.endsWith('.test.mjs')).length,
        tracked_files: git(['ls-files']).split('\n').filter(Boolean).length,
    };
    const drift = Object.entries(measured).filter(([key, value]) => declared.get(key) !== value)
        .map(([key, value]) => key + ': declared ' + declared.get(key) + ', measured ' + value);
    assert.deepEqual(drift, [], 'update the block in docs/STATE.md: ' + drift.join(' | '));
});

test('the text counter sees every mutation the module declares', async () => {
    // The counter matched only single quotes, so an entry written with double quotes was invisible
    // and the documented total silently under-reported. Comparing against the module itself means
    // a new entry style cannot hide again.
    const { MUTATIONS } = await import('../../scripts/mutate-gates.mjs');
    const counted = (mutationSource.match(/^\s{8}id: ['"]/gm) || []).length;
    assert.equal(counted, MUTATIONS.length,
        'the counter reads ' + counted + ' entries but the module declares ' + MUTATIONS.length);
    const files = new Set([...mutationSource.matchAll(/^\s{8}file: ['"]([^'"]+)['"]/gm)].map((m) => m[1])).size;
    const declaredFiles = new Set(MUTATIONS.map((m) => m.file).filter(Boolean)).size;
    assert.equal(files, declaredFiles,
        'the file counter reads ' + files + ' distinct files but the module declares ' + declaredFiles);
});
