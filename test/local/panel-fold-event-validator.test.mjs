/**
 * `foldEvent` decides whether a persisted panel event may enter the fold log. Both directions are
 * silent: a field it wrongly accepts is rendered as if it were real, and a field it wrongly
 * rejects makes the event disappear from the panel with no message. The existing test pinned the
 * replacement range and the job id; every other field was unexamined, so these walk the validator
 * field by field.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { foldEvent } from '../../lib/panel/types.js';

const base = { type: 'message/added', seq: 1, time: 1 };

test('the smallest valid event passes, and so does an event with every optional field', () => {
    assert.equal(foldEvent(base), true);
    assert.equal(foldEvent({
        ...base, role: 'assistant', callId: 'c1', rootCallId: 'r1', parentCallId: 'p1', name: 'n', reason: 'r',
        errorCode: 'E', jobId: 'j', kind: 'k', status: 's', target: 't',
        start: 0, insertedCount: 1, removedCount: 2, sourceEventSeqs: [0, 1],
        payload: { text: 'a', chars: 1, droppedChars: 0 },
        reasoning: null, arguments: { text: 'b' }, toolCalls: [], usageBuckets: ['x'],
        usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens: 3 },
    }), true, 'null text blocks are the way an absent block is spelled');
});

test('the identity fields are refused when they cannot identify anything', () => {
    const bad = [
        ['a missing type', { ...base, type: undefined }],
        ['an empty type', { ...base, type: '' }],
        ['a numeric type', { ...base, type: 7 }],
        ['a missing seq', { type: 'x', time: 1 }],
        ['a negative seq', { ...base, seq: -1 }],
        ['a fractional seq', { ...base, seq: 1.5 }],
        ['a seq beyond safe integers', { ...base, seq: Number.MAX_SAFE_INTEGER + 2 }],
        ['a missing time', { type: 'x', seq: 1 }],
        ['a negative time', { ...base, time: -1 }],
        ['a time past the representable range', { ...base, time: 8_640_000_000_000_001 }],
        ['a non-finite time', { ...base, time: Number.NaN }],
    ];
    for (const [label, value] of bad) assert.equal(foldEvent(value), false, label);
    assert.equal(foldEvent({ ...base, time: 8_640_000_000_000_000 }), true, 'the bound itself is allowed');
});

test('an optional string field is a string or absent, never a number', () => {
    for (const key of ['role', 'callId', 'rootCallId', 'parentCallId', 'name', 'reason', 'errorCode', 'jobId', 'kind', 'status', 'target']) {
        assert.equal(foldEvent({ ...base, [key]: 5 }), false, key);
        assert.equal(foldEvent({ ...base, [key]: undefined }), true, key);
    }
});

test('a text block carries text, chars and droppedChars or nothing at all', () => {
    const bad = [
        ['a string block', { ...base, payload: 'text' }],
        ['an array block', { ...base, payload: [] }],
        ['a numeric text', { ...base, payload: { text: 5 } }],
        ['a non-finite char count', { ...base, payload: { chars: Number.POSITIVE_INFINITY } }],
        ['a string dropped count', { ...base, payload: { droppedChars: 'many' } }],
        ['the same on the reasoning block', { ...base, reasoning: { text: 5 } }],
        ['and on the arguments block', { ...base, arguments: { chars: 'many' } }],
    ];
    for (const [label, value] of bad) assert.equal(foldEvent(value), false, label);
    assert.equal(foldEvent({ ...base, payload: { chars: 0, droppedChars: 0 } }), true, 'a block without text is fine');
});

test('token totals are numbers or absent, and the bucket list holds strings', () => {
    assert.equal(foldEvent({ ...base, usage: { totalTokens: 'many' } }), false);
    assert.equal(foldEvent({ ...base, usage: { cacheWriteTokens: Number.NaN } }), false);
    assert.equal(foldEvent({ ...base, usage: [] }), false, 'an array is not a usage record');
    assert.equal(foldEvent({ ...base, usage: 'many' }), false);
    assert.equal(foldEvent({ ...base, usage: null }), true, 'an absent record is not a malformed one');
    assert.equal(foldEvent({ ...base, usage: { inputTokens: 0 } }), true, 'a single present total is enough');
    assert.equal(foldEvent({ ...base, usageBuckets: [1] }), false);
    assert.equal(foldEvent({ ...base, usageBuckets: 'x' }), false);
    assert.equal(foldEvent({ ...base, toolCalls: 'x' }), false);
    assert.equal(foldEvent({ ...base, toolCalls: null }), false, 'null is not an absent list here');
});
