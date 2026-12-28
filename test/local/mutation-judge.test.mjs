/**
 * The script that decides whether every other gate works had no test for its own verdict. This file
 * pins that verdict: what makes a run `survived`, `caught`, `harness-error` or unlabelable, and what
 * `late` actually means. Every case is a shape the real runner produces, written down so the rule can
 * be read without running 418 mutations.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { failureLines, judgeRun } from '../../scripts/mutate-gates.mjs';

const late = (verdict, gate) => verdict.outcome === 'caught' && verdict.labeled !== false
    && !String(verdict.first ?? '').includes(gate);

test('a mutation the gate still passes is survived, and says so', () => {
    const verdict = judgeRun({ gate: 'alpha', status: 0, output: 'ℹ pass 3', wanted: undefined });
    assert.equal(verdict.outcome, 'survived');
    assert.equal(verdict.detail, 'the gate passed on broken input');
});

test('the label names the failing line a reader sees first', () => {
    const output = '✖ alpha (1ms)\n✖ beta (2ms)\n';
    const verdict = judgeRun({ gate: 'alpha', status: 1, output, wanted: undefined });
    assert.equal(verdict.outcome, 'caught');
    assert.equal(verdict.labeled, true);
    assert.equal(late(verdict, 'alpha'), false, 'the named check is the first failure');
});

test('a label further down the run is caught, but late', () => {
    const output = '✖ beta (1ms)\n✖ alpha (2ms)\n';
    const verdict = judgeRun({ gate: 'alpha', status: 1, output, wanted: undefined });
    assert.equal(verdict.outcome, 'caught');
    assert.equal(verdict.labeled, true, 'the text is in the failing output');
    assert.equal(late(verdict, 'alpha'), true, 'and the reader still sees another failure first');
    assert.equal(verdict.detail, '✖ alpha (2ms)', 'the detail quotes the labelled line, not the first');
});

test('a red run that never names the label is caught but unlabelled', () => {
    const verdict = judgeRun({ gate: 'alpha', status: 1, output: '✖ beta (1ms)', wanted: undefined });
    assert.equal(verdict.outcome, 'caught');
    assert.equal(verdict.labeled, false);
    assert.match(verdict.detail, /^\(unlabeled\) /u);
});

test('a gate that refuses to check is not counted as a catch', () => {
    const verdict = judgeRun({ gate: 'alpha', status: 1, output: 'cannot check here', wanted: 3 });
    assert.equal(verdict.outcome, 'harness-error');
    assert.match(verdict.detail, /instead of 3/u);
});

test("node's summary line is not a failure line", () => {
    const lines = failureLines('✖ failing tests:\n✖ alpha (1ms)');
    assert.deepEqual(lines, ['✖ alpha (1ms)'], 'the summary must not stand in for the check');
    const verdict = judgeRun({ gate: 'alpha', status: 1, output: '✖ failing tests:\n✖ alpha (1ms)', wanted: undefined });
    assert.equal(late(verdict, 'alpha'), false);
});

test('a gate that prints prose instead of a test name still has a failure line', () => {
    const output = 'the cache is stale\nPASS everything else';
    assert.deepEqual(failureLines(output), ['the cache is stale'], 'a prose gate keeps the sentence that explains the red');
    const verdict = judgeRun({ gate: 'stale', status: 1, output, wanted: undefined });
    assert.equal(verdict.labeled, true, 'so a gate with no test runner can still be labelled');
    assert.equal(verdict.first, 'the cache is stale', 'and that sentence is the first failure line');
});


test('the source line node echoes under a caret is not the failure', () => {
    const output = [
        'file:///repo/bin/native-runtime.mjs:96',
        "if (!verdict.ok) throw Error(`Runtime provenance mismatch: ${target}`)",
        '               ^',
        'Error: Runtime provenance mismatch: desktop',
    ].join('\n');
    assert.deepEqual(failureLines(output), ['Error: Runtime provenance mismatch: desktop'],
        'the reader needs the message, not the code that threw it');
});

test('a red run with no failure line still reports the exit it saw', () => {
    const verdict = judgeRun({ gate: 'alpha', status: 4, output: 'nothing useful', wanted: undefined });
    assert.equal(verdict.outcome, 'caught');
    assert.equal(verdict.detail, '(unlabeled) exit 4');
});
