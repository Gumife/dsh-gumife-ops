/**
 * The TUI activity store decides what the sidebar says happened: how many calls ran, which are
 * still running, how many failed to settle, and whether the view had to drop anything. Nothing
 * imported it, so every one of those counters was unobserved -- and a wrong counter is silent:
 * the panel simply reports a different number than the run.
 *
 * The store is deliberately narrow (own tools only, monotonic seq, bounded active set), which is
 * exactly what makes the boundaries worth pinning: each bound changes what an operator sees.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { FILE_TOOLS, publicToolName } from '../../lib/policy.js';
import { createActivityStore, resolveActivityConfig } from '../../lib/tui/activity.js';

const TOOL = publicToolName(FILE_TOOLS[0]);
const start = (seq, time, id = 'c1', name = TOOL) => ({ type: 'tool/call', seq, time, data: { callId: id, name } });
const settle = (seq, time, value, id = 'c1') => ({
    type: 'tool/result', seq, time,
    data: { message: { source: { callId: id }, isError: false, content: [{ type: 'text', text: JSON.stringify(value) }] } },
});
const nestedStart = (seq, time, id = 's1', name = TOOL) => ({ type: 'tool/ptc-dispatch-start', seq, time, data: { subCallId: id, name } });
const nestedSettle = (seq, time, value, id = 's1', isError = false) => ({
    type: 'tool/ptc-dispatch', seq, time,
    data: { subCallId: id, name: TOOL, isError, content: [{ type: 'text', text: JSON.stringify(value) }] },
});

test('the retention config refuses what it cannot honour, and nothing else', () => {
    assert.deepEqual(resolveActivityConfig({}), { maxSessions: 32, maxActive: 128, recentLimit: 8 });
    assert.equal(Object.isFrozen(resolveActivityConfig({})), true);
    assert.throws(() => resolveActivityConfig({ maxSessions: 0 }), /maxSessions must be an integer from 1 to 256/u);
    assert.throws(() => resolveActivityConfig({ maxSessions: 257 }), /maxSessions/u);
    assert.throws(() => resolveActivityConfig({ maxActive: 1025 }), /maxActive/u);
    assert.throws(() => resolveActivityConfig({ recentLimit: 65 }), /recentLimit/u);
    assert.throws(() => resolveActivityConfig({ recentLimit: 1.5 }), /recentLimit/u);
    assert.throws(() => resolveActivityConfig({ unknown: 1 }), /Unknown TUI activity config key: unknown/u);
    assert.throws(() => resolveActivityConfig([]), /must be an object/u);
    assert.equal(resolveActivityConfig({ recentLimit: 64 }).recentLimit, 64);
});

test('a settled call is counted once, with its outcome and duration', () => {
    const store = createActivityStore({});
    assert.equal(store.observe('s1', start(1, 1000)), true);
    assert.equal(store.snapshot('s1').running, 1);
    assert.equal(store.observe('s1', settle(2, 1005, { status: 'completed', done: 3 })), true);
    const snapshot = store.snapshot('s1');
    assert.equal(snapshot.total, 1);
    assert.equal(snapshot.running, 0);
    assert.equal(snapshot.returned, 1);
    assert.equal(snapshot.errors, 0);
    assert.equal(snapshot.business.completed, 1);
    assert.equal(snapshot.recent.length, 1);
    assert.equal(snapshot.recent[0].status, 'returned');
    assert.equal(snapshot.recent[0].durationMs, 5);
    assert.equal(snapshot.active.length, 0);
});

test('a transport failure is an error, not a business outcome', () => {
    const store = createActivityStore({});
    store.observe('s1', start(1, 1000));
    const failed = { type: 'tool/result', seq: 2, time: 1001,
        data: { message: { source: { callId: 'c1' }, isError: true, content: [{ type: 'text', text: '{}' }] } } };
    assert.equal(store.observe('s1', failed), true);
    const snapshot = store.snapshot('s1');
    assert.equal(snapshot.errors, 1);
    assert.equal(snapshot.returned, 0);
    assert.equal(snapshot.recent[0].status, 'error');
    assert.equal(snapshot.business.unconfirmed, 1, 'a failed transport carries no business outcome at all');
});

test('a nested call settles only the call it names', () => {
    const store = createActivityStore({});
    store.observe('s1', nestedStart(1, 1000, 'a'));
    const wrongName = nestedSettle(2, 1001, { status: 'completed' }, 'a');
    wrongName.data.name = 'someone-else';
    assert.equal(store.observe('s1', wrongName), false, 'a dispatch for another name is not a settle');
    assert.equal(store.observe('s1', nestedSettle(3, 1002, { status: 'completed' }, 'a')), true);
    assert.equal(store.snapshot('s1').business.completed, 1);
});

test('a failed nested dispatch is an error, not a return', () => {
    const store = createActivityStore({});
    store.observe('s1', nestedStart(1, 1000, 'x'));
    assert.equal(store.observe('s1', nestedSettle(2, 1001, { status: 'completed' }, 'x', true)), true);
    const snapshot = store.snapshot('s1');
    assert.equal(snapshot.errors, 1);
    assert.equal(snapshot.returned, 0);
    assert.equal(snapshot.recent[0].status, 'error');
});

test('an out-of-order event changes nothing', () => {
    const store = createActivityStore({});
    store.observe('s1', start(5, 1000));
    assert.equal(store.observe('s1', start(5, 1001, 'c2')), false, 'the same seq is not newer');
    assert.equal(store.observe('s1', start(4, 1002, 'c3')), false, 'an older seq is dropped');
    assert.equal(store.snapshot('s1').total, 1);
});

test('the active set is bounded, and the bound is reported', () => {
    const store = createActivityStore({ maxActive: 1 });
    assert.equal(store.observe('s1', start(1, 1000, 'a')), true);
    assert.equal(store.observe('s1', start(2, 1001, 'b')), false);
    const snapshot = store.snapshot('s1');
    assert.equal(snapshot.limited, true);
    assert.equal(snapshot.total, 1);
    assert.equal(store.observe('s1', settle(3, 1002, { status: 'completed' }, 'a')), true, 'the tracked call still settles');
});

test('another tool is not ours to track', () => {
    const store = createActivityStore({});
    assert.equal(store.observe('s1', start(1, 1000, 'c1', 'unrelated_tool')), false);
    assert.equal(store.observe('s1', settle(2, 1001, { status: 'completed' })), false);
    assert.equal(store.snapshot('s1').total, 0);
});

test('the session cache keeps the most recent sessions only', () => {
    const store = createActivityStore({ maxSessions: 1 });
    store.observe('first', start(1, 1000));
    store.observe('second', start(1, 1001));
    assert.equal(store.snapshot('first').total, 0, 'the older session was evicted');
    assert.equal(store.snapshot('second').total, 1);
});

test('a disposed store observes nothing and tells its listeners once', () => {
    const store = createActivityStore({});
    let calls = 0;
    const off = store.subscribe(() => { calls += 1; });
    store.observe('s1', start(1, 1000));
    assert.equal(calls, 1);
    store.dispose();
    assert.equal(calls, 2, 'disposal notifies so the view can re-render');
    assert.equal(store.observe('s1', start(2, 1001)), false);
    off();
});

test('the recent list keeps the newest results and floors a backwards clock', () => {
    const store = createActivityStore({ recentLimit: 1 });
    store.observe('s1', start(1, 1000, 'a'));
    store.observe('s1', settle(2, 1001, { status: 'completed' }, 'a'));
    store.observe('s1', start(3, 1002, 'b'));
    store.observe('s1', settle(4, 1003, { status: 'completed' }, 'b'));
    const snapshot = store.snapshot('s1');
    assert.equal(snapshot.recent.length, 1, 'the list is capped at the configured size');
    assert.equal(snapshot.recent[0].id, 'b', 'and it is the newest one');
    store.observe('s1', start(5, 2000, 'c'));
    store.observe('s1', settle(6, 1500, { status: 'completed' }, 'c'));
    assert.equal(store.snapshot('s1').recent[0].durationMs, 0, 'a settle before its start reports no negative time');
});
 
