/**
 * A mutation's `gate` is only useful if it names text the run can actually print. Six labels
 * silently stopped being able to: they were written with backslashes (`test\local\x.test.mjs`),
 * `\l` and `\a` are invalid escapes inside a JS string, and the stored value came out as
 * `testlocalx.test.mjs` -- a string that exists nowhere, so those mutations were
 * caught-but-unlabeled and could not be used to argue anything.
 *
 * The check is a pure function over (labels, corpus) so the rule itself can be tested with
 * synthetic labels; the real table is then checked with the same function. The corpus must
 * exclude the mutation table, or every label would be findable by definition and a corrupted
 * one would pass -- that is not a hypothetical: the first version of this test did exactly
 * that and went green on a label I had deliberately broken.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MUTATIONS } from '../../scripts/mutate-gates.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CODE_ROOTS = ['lib', 'bin', 'scripts', 'test'];
const SELF = path.join('scripts', 'mutate-gates.mjs');
const EXTENSIONS = /\.(?:mjs|js|cjs|json)$/u;
const MIN_LENGTH = 10;

function collect(directory, out = []) {
    let entries;
    try {
        entries = fs.readdirSync(directory, { withFileTypes: true });
    }
    catch {
        return out;
    }
    for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) collect(full, out);
        else if (EXTENSIONS.test(entry.name)) out.push(full);
    }
    return out;
}

export function labelProblems(labels, corpus, fileNames = new Set(), minLength = MIN_LENGTH) {
    const problems = [];
    for (const item of labels) {
        const gate = item?.gate;
        if (typeof gate !== 'string' || gate.trim() === '') problems.push(`${item?.id} has no label`);
        else if (/[\r\n]/u.test(gate)) problems.push(`${item.id} label spans lines`);
        else if (gate.trim().length < minLength) problems.push(`${item.id} label is too short to be evidence`);
        // A file-scope failure prints the test file, not an assertion, so the file's own name is
        // the only honest label available there; it still has to be a file that exists.
        else if (!corpus.includes(gate) && !fileNames.has(gate)) problems.push(`${item.id} label exists nowhere in the code`);
    }
    return problems;
}

const files = CODE_ROOTS.flatMap((root) => collect(path.join(ROOT, root)))
    .filter((file) => !file.endsWith(path.join(...SELF.split('/'))));
const corpus = files.map((file) => fs.readFileSync(file, 'utf8')).join('\n');

test('the corpus is the code under mutation, without the table that names the labels', () => {
    assert.ok(corpus.includes('export function'), 'the code under mutation is in the corpus');
    const self = path.join(ROOT, 'scripts', 'mutate-gates.mjs');
    assert.ok(!files.includes(self), 'the table itself is not read, or every label would match itself');
    assert.ok(files.length > 500, `the corpus covers the code tree, saw ${files.length} files`);
});

test('the rule accepts a label that names a real sentence and rejects the rest', () => {
    const samples = [
        { id: 'real', gate: 'a real sentence from the output' },
        { id: 'short', gate: 'x' },
        { id: 'absent', gate: 'a sentence nothing prints anywhere' },
        { id: 'multi', gate: 'a real sentence\nwith a second line' },
        { id: 'empty', gate: '   ' },
        { id: 'missing' },
        { id: 'byFile', gate: 'a.test.mjs' },
    ];
    const problems = labelProblems(samples, 'a real sentence from the output and more', new Set(['a.test.mjs']));
    assert.deepEqual(problems, [
        'short label is too short to be evidence',
        'absent label exists nowhere in the code',
        'multi label spans lines',
        'empty has no label',
        'missing has no label',
    ]);
});

const testFileNames = new Set(files.filter((file) => file.startsWith(path.join(ROOT, 'test'))).map((file) => path.basename(file)));

test('every label in the table survives the rule', () => {
    assert.deepEqual(labelProblems(MUTATIONS, corpus, testFileNames), []);
});
