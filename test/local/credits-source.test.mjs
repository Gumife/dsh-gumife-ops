// The radar spawns credits-expiry-report/report.mjs by the absolute path recorded in
// ~/.dsh/credits-expiry/source.json. When that path rots the badge keeps showing a date and
// latest.json silently stops being written, so these three answers are what notices. They were
// only ever written in verify.ps1, against live machine state, where none of them could be made
// to fail; here every branch is constructed in a temporary tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { entryVerdict, modulesVerdict, sourceVerdict } from '../../scripts/check-credits-source.mjs';

function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'ops-credits-'));
    return { root, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('the report entry has to exist, and the message names the path it looked for', () => {
    const { root, done } = fixture();
    try {
        const missing = entryVerdict(root);
        assert.equal(missing.ok, false);
        assert.match(missing.message, /credits report entry is missing: .*report\.mjs$/);
        writeFileSync(join(root, 'report.mjs'), 'export {};\n');
        assert.equal(entryVerdict(root).ok, true);
    }
    finally { done(); }
});

test('an empty lib directory is a missing-modules answer, not a zero', () => {
    const { root, done } = fixture();
    try {
        assert.equal(modulesVerdict(root).ok, false, 'no lib at all');
        mkdirSync(join(root, 'lib'));
        assert.equal(modulesVerdict(root).ok, false, 'empty lib');
        writeFileSync(join(root, 'lib', 'a.mjs'), 'export const a = 1;\n');
        assert.equal(modulesVerdict(root).ok, true, 'one module is enough');
        writeFileSync(join(root, 'lib', 'notes.txt'), 'not a module\n');
        assert.equal(modulesVerdict(root).ok, true, 'a non-module file changes nothing');
    }
    finally { done(); }
});

test('an absent source.json is allowed, because then the radar does not refresh at all', () => {
    const { root, done } = fixture();
    try {
        assert.equal(sourceVerdict(join(root, 'source.json')).ok, true);
    }
    finally { done(); }
});

test('a source.json that is unreadable says so instead of passing quietly', () => {
    const { root, done } = fixture();
    try {
        const file = join(root, 'source.json');
        writeFileSync(file, '{ not json');
        const verdict = sourceVerdict(file);
        assert.equal(verdict.ok, false);
        assert.match(verdict.message, /source\.json is unreadable: .*source\.json \(/);
    }
    finally { done(); }
});

test('a blank or non-string script field is its own answer', () => {
    const { root, done } = fixture();
    try {
        for (const record of [{}, { script: '' }, { script: '   ' }, { script: 42 }]) {
            const file = join(root, 'source.json');
            writeFileSync(file, JSON.stringify(record));
            const verdict = sourceVerdict(file);
            assert.equal(verdict.ok, false, JSON.stringify(record));
            assert.match(verdict.message, /source\.json names no script:/);
        }
    }
    finally { done(); }
});

test('the script a source.json names has to be a file, not just a string', () => {
    const { root, done } = fixture();
    try {
        const file = join(root, 'source.json');
        writeFileSync(join(root, 'report.mjs'), 'export {};\n');
        writeFileSync(file, JSON.stringify({ script: join(root, 'report.mjs') }));
        assert.equal(sourceVerdict(file).ok, true);
        mkdirSync(join(root, 'a-directory.mjs'));
        writeFileSync(file, JSON.stringify({ script: join(root, 'a-directory.mjs') }));
        const verdict = sourceVerdict(file);
        assert.equal(verdict.ok, false, 'a directory is not a script');
        assert.match(verdict.message, /points at a missing script:/);
    }
    finally { done(); }
});
