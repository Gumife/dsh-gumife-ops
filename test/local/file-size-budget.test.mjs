// A rule that lives in a comment cannot fail. `ops-coverage/file-size-budget.json` is the same rule
// as a number: a file already at or above the threshold may only get shorter. Two files are exempt
// because growing is their design (the mutation table, the generated client bundle).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { BUDGET_PATH, EXEMPT, THRESHOLD, countLines, measure, verdict } from '../../ops-coverage/file-size-budget.mjs';

const budget = JSON.parse(fs.readFileSync(BUDGET_PATH, 'utf8'));

test('a file inside its budget is fine', () => {
    assert.deepEqual(verdict('lib/a.js', 100, { 'lib/a.js': 120 }), { status: 'ok', lines: 100, cap: 120 });
    assert.equal(verdict('lib/a.js', 120, { 'lib/a.js': 120 }).status, 'ok', 'exactly at the cap is allowed');
});

// The whole point of the file: a module that is already large may not quietly gain another branch.
test('a file over its budget says how far over it is', () => {
    const answer = verdict('lib/a.js', 130, { 'lib/a.js': 120 });
    assert.equal(answer.status, 'over');
    assert.equal(answer.message.includes('130 lines'), true, answer.message);
    assert.equal(answer.message.includes('budget is 120'), true, answer.message);
});

test('a recorded file that is gone is reported, not silently dropped from the budget', () => {
    const answer = verdict('lib/gone.js', undefined, { 'lib/gone.js': 400 });
    assert.equal(answer.status, 'gone');
    assert.equal(answer.message.includes('no longer exists'), true, answer.message);
});

test('a large file with no budget is unrecorded', () => {
    assert.equal(verdict('lib/new.js', 500, {}).status, 'unrecorded');
});

test('the measurement walks sources and counts physical lines', () => {
    // The walker joins with the platform separator, so match on the tail rather than on '/'.
    const fake = (file) => (file.endsWith('a.js') ? 'a\nb\nc\n' : 'x\n');
    const tree = (dir) => (dir === 'lib'
        ? [{ name: 'a.js', isDirectory: () => false }, { name: 'nested', isDirectory: () => true }]
        : [{ name: 'deep.mjs', isDirectory: () => false }]);
    const measured = measure(['lib'], fake, tree);
    assert.equal(measured.get('lib/a.js'), 3);
    assert.equal(measured.get('lib/nested/deep.mjs'), 1);
});

test('the physical line count is the one the other ledgers use', () => {
    assert.equal(countLines(''), 0);
    assert.equal(countLines('a\n'), 1);
    assert.equal(countLines('a\nb'), 2);
});

test('the recorded budget only names files that are large, and none of the exempt ones', () => {
    const files = Object.keys(budget);
    assert.ok(files.length > 0, 'a budget with nothing in it would pass forever');
    for (const file of EXEMPT) assert.equal(files.includes(file), false, file + ' grows by design and must not be capped');
    for (const file of files) {
        assert.ok(fs.existsSync(file), 'recorded file is gone: ' + file);
        assert.ok(countLines(fs.readFileSync(file, 'utf8')) >= THRESHOLD, file + ' is recorded but no longer large');
    }
});

// The live check: today's tree has to satisfy today's budget.
test('every measured file is inside its budget', () => {
    const measured = measure();
    const problems = [];
    for (const file of Object.keys(budget)) {
        const answer = verdict(file, measured.get(file), budget);
        if (answer.status !== 'ok') problems.push(answer.message);
    }
    assert.deepEqual(problems, []);
});

test('no large file has been left without a budget', () => {
    const measured = measure();
    const missing = [...measured].filter(([file, lines]) => lines >= THRESHOLD && budget[file] === undefined && !EXEMPT.includes(file)).map(([file]) => file);
    assert.deepEqual(missing, []);
});
