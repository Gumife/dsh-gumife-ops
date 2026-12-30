#!/usr/bin/env node
/**
 * Create a test file with the three registrations it needs already made.
 *
 * A new file under `test/local/` has to appear in `ops-coverage/manifest-aux.csv` and be named in
 * `docs/AUDIT-COVERAGE.md`, or `check-aux` refuses the tree. Two of those steps are pure typing and
 * were missed three times in one evening (2026-12-30); the judgement -- what the case pins and how
 * many lines it is -- stays with the author, and the basis text says so.
 *
 * Usage: node scripts/new-test.mjs <name>
 *   name  lower-case, digits and dashes; the file becomes test/local/<name>.test.mjs
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const MANIFEST = path.join(ROOT, 'ops-coverage', 'manifest-aux.csv');
const LEDGER = path.join(ROOT, 'docs', 'AUDIT-COVERAGE.md');
const REGISTER = '## 用例登记（scripts/new-test.mjs）';
const name = process.argv[2];
if (name === undefined || !/^[a-z0-9][a-z0-9-]*$/u.test(name)) {
    console.error('usage: node scripts/new-test.mjs <name>   (lower-case, digits, dashes)');
    process.exit(1);
}
const rel = 'test/local/' + name + '.test.mjs';
const full = path.join(ROOT, rel);
if (existsSync(full)) {
    console.error(rel + ' already exists');
    process.exit(1);
}

const body = [
    "/** What this file pins, in one sentence: the rule, not the mechanism. */",
    "import { strict as assert } from 'node:assert';",
    "import test from 'node:test';",
    "",
    "// TODO replace the skip with the case this file exists to pin, then correct the basis text in",
    "// ops-coverage/manifest-aux.csv: its `read all N lines` count and what those lines show.",
    "test.skip('<the rule this case pins>', () => {",
    "    assert.ok(true);",
    "});",
    "",
].join(String.fromCharCode(10));
writeFileSync(full, body);

const count = body.split(String.fromCharCode(10)).length - 1;
const manifest = readFileSync(MANIFEST, 'utf8');
const row = rel + ',' + count + ',read,read all ' + count + ' lines: <say what these lines show>';
if (!manifest.includes(rel))
    writeFileSync(MANIFEST, manifest.replace(/\n$/, '') + String.fromCharCode(10) + row + String.fromCharCode(10));

const ledger = readFileSync(LEDGER, 'utf8');
if (!ledger.includes(rel)) {
    const block = (ledger.includes(REGISTER) ? '' : String.fromCharCode(10) + REGISTER + String.fromCharCode(10)) + '- ' + rel;
    appendFileSync(LEDGER, block + String.fromCharCode(10));
}

console.log('created ' + rel + ' (' + count + ' lines)');
console.log('registered in ops-coverage/manifest-aux.csv and named in ' + path.basename(LEDGER));
console.log('next: write the case, then correct both the basis text and the line count');
