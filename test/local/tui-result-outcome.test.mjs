/**
 * `resultDetails` decides what the TUI says a tool call did: completed, planned, partial, error,
 * rejected, unknown, or -- when it cannot prove anything -- unconfirmed. Nothing imported it, so
 * every branch was unobserved, and the two ways it can be wrong are both silent: a failed call
 * reported as completed, or a real result reported as unconfirmed so the row says nothing.
 *
 * The precedence is the interesting part: host metadata wins over parsed content, a host-side
 * failure demotes a completed or planned verdict, and only literal shapes are accepted.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { OUTCOME_META } from '../../lib/kernel/presentation-outcome.js';
import { FILE_TOOLS, publicToolName } from '../../lib/policy.js';
import { record, resultDetails } from '../../lib/tui/result.js';

const TOOL = publicToolName(FILE_TOOLS[0]);
const envelope = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const host = (value, extra = {}) => ({ message: envelope(value), ...extra });

test('a tool outside the JSON set, or data that is not a record, proves nothing', () => {
    assert.deepEqual(resultDetails('some_other_tool', { status: 'completed' }), { outcome: 'unconfirmed' });
    assert.deepEqual(resultDetails('some_other_tool', host({ status: 'completed' })), { outcome: 'unconfirmed' },
        'the same envelope from a tool outside the set still proves nothing');
    assert.deepEqual(resultDetails(TOOL, []), { outcome: 'unconfirmed' });
    assert.deepEqual(resultDetails(TOOL, null), { outcome: 'unconfirmed' });
    assert.equal(record({}), true);
    assert.equal(record([]), false, 'an array is not a record here');
});

test('the outcome ladder separates every state, and completed is not the fallback', () => {
    const outcome = (value, extra) => resultDetails(TOOL, host(value), extra).outcome;
    assert.equal(outcome({ status: 'completed' }), 'completed');
    assert.equal(outcome({ status: 'completed', dryRun: true }), 'planned');
    assert.equal(outcome({ status: 'planned' }), 'planned');
    assert.equal(outcome({ status: 'partial' }), 'partial');
    assert.equal(outcome({ status: 'completed', failed: 1 }), 'partial', 'a failed count outranks completed');
    assert.equal(outcome({ status: 'failed' }), 'error');
    assert.equal(outcome({ status: 'error' }), 'error');
    assert.equal(outcome({ status: 'rejected' }), 'rejected');
    assert.equal(outcome({ status: 'unknown' }), 'unknown');
    assert.equal(outcome({ status: 'completed', unknown: 1 }), 'unknown', 'an unknown count outranks completed');
    assert.equal(outcome({ status: 'completed', error: { effectState: 'unknown' } }), 'unknown');
    assert.equal(outcome({ status: 'something-else' }), 'unconfirmed');
    assert.equal(outcome({}), 'unconfirmed');
});

test('a host-side failure demotes a verdict it cannot support', () => {
    const failed = { message: envelope({ status: 'completed' }), error: 'host refused' };
    assert.equal(resultDetails(TOOL, failed).outcome, 'unconfirmed');
    const planned = { message: envelope({ status: 'planned' }), error: 'host refused' };
    assert.equal(resultDetails(TOOL, planned).outcome, 'unconfirmed');
    const alreadyError = { message: envelope({ status: 'error' }), error: 'host refused' };
    assert.equal(resultDetails(TOOL, alreadyError).outcome, 'error', 'an error stays an error');
    const nestedFlag = { message: { ...envelope({ status: 'completed' }), isError: true } };
    assert.equal(resultDetails(TOOL, nestedFlag).outcome, 'unconfirmed');
    const nestedCall = { content: envelope({ status: 'completed' }).content, isError: true };
    assert.equal(resultDetails(TOOL, nestedCall, true).outcome, 'unconfirmed', 'a nested call reads data.isError, not message.isError');
});

test('host presentation metadata wins over the parsed envelope', () => {
    const data = host({ status: 'completed' });
    data.meta = { [OUTCOME_META]: { status: 'error', failed: 2 } };
    const details = resultDetails(TOOL, data);
    assert.equal(details.outcome, 'error');
    assert.equal(details.failed, 2);
    const nested = { content: envelope({ status: 'completed' }).content, meta: { [OUTCOME_META]: { status: 'error' } } };
    assert.equal(resultDetails(TOOL, nested, true).outcome, 'completed', 'a nested call has no host metadata to trust');
});

test('only one text block holding JSON is an envelope', () => {
    assert.deepEqual(resultDetails(TOOL, { message: { content: [] } }), { outcome: 'unconfirmed' });
    const completedBlock = { type: 'text', text: JSON.stringify({ status: 'completed' }) };
    assert.deepEqual(resultDetails(TOOL, { message: { content: [completedBlock, { type: 'text', text: 'locator' }] } }),
        { outcome: 'unconfirmed' }, 'a spill preview plus locator is not the envelope, whatever the first block says');
    assert.deepEqual(resultDetails(TOOL, { message: { content: [{ type: 'image', text: '{}' }] } }), { outcome: 'unconfirmed' });
    assert.deepEqual(resultDetails(TOOL, { message: { content: [{ type: 'text', text: 'not json' }] } }), { outcome: 'unconfirmed' });
    assert.deepEqual(resultDetails(TOOL, { message: { content: [{ type: 'text', text: '[1]' }] } }),
        { outcome: 'unconfirmed' }, 'a JSON array is not an envelope');
    const huge = JSON.stringify({ status: 'completed', done: 1, pad: 'x'.repeat(70 * 1024) });
    assert.deepEqual(resultDetails(TOOL, { message: { content: [{ type: 'text', text: huge }] } }), { outcome: 'unconfirmed' });
});

test('a summary keeps only the counts and flags it can trust', () => {
    const details = resultDetails(TOOL, host({
        status: 'completed', done: 2, total: 5, failed: 0, omitted: 3, nextOffset: 7,
        complete: false, dryRun: undefined, error: { code: 'DOWNLOAD_TO_FILE' },
    }));
    assert.equal(details.outcome, 'completed');
    assert.equal(details.done, 2);
    assert.equal(details.total, 5);
    assert.equal(details.failed, 0, 'a zero count is a fact, not an absence');
    assert.equal(details.omitted, 3);
    assert.equal(details.nextOffset, 7);
    assert.equal(details.complete, false);
    assert.equal(details.errorCode, 'DOWNLOAD_TO_FILE');
    assert.deepEqual(Object.keys(details).sort(), ['complete', 'done', 'errorCode', 'failed', 'nextOffset', 'omitted', 'outcome', 'total']);
    const untrusted = resultDetails(TOOL, host({ status: 'completed', done: -1, total: 1.5, failed: '3', error: { code: 'lowercase' } }));
    assert.equal(untrusted.done, undefined, 'a negative count is not a count');
    assert.equal(untrusted.total, undefined, 'a fractional count is not a count');
    assert.equal(untrusted.failed, undefined, 'a string is not a count');
    assert.equal(untrusted.errorCode, undefined, 'a code the host could not have produced is dropped');
});

test('the returned facts are frozen', () => {
    const details = resultDetails(TOOL, host({ status: 'completed' }));
    assert.equal(Object.isFrozen(details), true);
});
