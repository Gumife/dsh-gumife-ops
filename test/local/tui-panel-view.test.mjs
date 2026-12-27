/**
 * The OPS panel is an injected-React component: `createOpsPanel(store, attention)` returns a
 * function that receives React, the UI primitives, the host and the box size. Nothing imported
 * it, so the only things that could have broken silently were the ones an operator reads: which
 * session the numbers describe, whether the acknowledgement line appears, what f/n/p/a do, and
 * whether the output is ever taller than the box.
 *
 * A fake React keeps this honest: the component is pure wiring, so the state transitions are the
 * behaviour worth pinning.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOpsPanel } from '../../lib/tui/panel.js';

function harness({ snapshot, alert, sessionId = 's1', focused = true, lang = 'en', height = 24 }) {
    const key = (input, extra = {}) => ({ input, key: {}, preventDefault() { }, ...extra });
    const calls = { acknowledged: 0, prevented: 0, handler: undefined };
    const state = { current: undefined };
    const React = {
        useSyncExternalStore(subscribe, get) { return get(); },
        useState(initial) {
            if (state.current === undefined) state.current = initial;
            return [state.current, (next) => { state.current = next; }];
        },
        useEffect(fn) { fn(); },
        createElement(type, props, ...children) { return { type, props, children }; },
    };
    const host = {
        focused,
        snapshot: () => ({ sessionId, lang }),
        onKey: (handler) => { calls.handler = handler; return () => { calls.handler = undefined; }; },
    };
    const store = { subscribe: () => () => { }, snapshot: () => snapshot };
    const attentionStore = {
        subscribe: () => () => { },
        snapshot: () => alert,
        acknowledge: () => { calls.acknowledged += 1; return true; },
    };
    const OpsPanel = createOpsPanel(store, attentionStore);
    const element = OpsPanel({ React, ui: { Box: 'Box', Text: 'Text' }, host, width: 80, height });
    const texts = () => element.children.map((child) => child.children[0]);
    return { calls, element, key, texts, state, host };
}

const emptySnapshot = () => ({ total: 0, running: 0, returned: 0, errors: 0, limited: false, active: [], recent: [], business: { rejected: 0, unknown: 0, error: 0, partial: 0 } });

test('with no session the panel says so instead of showing zeroes', () => {
    const { texts } = harness({ snapshot: emptySnapshot(), alert: { unread: 0, capped: false }, sessionId: '' });
    const lines = texts();
    assert.deepEqual(lines, ['No active session']);
});

test('an unread alert adds its line, marks a capped count, and offers the acknowledgement key', () => {
    const capped = harness({ snapshot: emptySnapshot(), alert: { unread: 3, capped: true }, sessionId: '' });
    assert.deepEqual(capped.texts(), ['All sessions · alerts 3+', 'No active session', 'a: ack all alerts']);
    const exact = harness({ snapshot: emptySnapshot(), alert: { unread: 3, capped: false }, sessionId: '' });
    assert.equal(exact.texts()[0], 'All sessions · alerts 3', 'a count that is not capped does not wear a plus');
    const zero = harness({ snapshot: emptySnapshot(), alert: { unread: 0, capped: false }, sessionId: '' });
    assert.deepEqual(zero.texts(), ['No active session'], 'no alert line and no ack hint without unread alerts');
});

test('the lines never exceed the box height, even when the content would', () => {
    const snapshot = { ...emptySnapshot(), total: 40, recent: Array.from({ length: 40 }, (_, index) => ({ name: 'tool' + index, status: 'completed', outcome: 'completed', durationMs: 1 })) };
    for (const height of [4, 8, 24, 60]) {
        const { texts } = harness({ snapshot, alert: { unread: 0 }, height });
        assert.ok(texts().length <= height, `height ${height} produced ${texts().length} lines`);
    }
});

test('an empty store says there is nothing yet, and a filtered-out store says why', () => {
    const empty = harness({ snapshot: emptySnapshot(), alert: { unread: 0 } });
    assert.ok(empty.texts().includes('No OPS calls observed yet'), empty.texts().join(' | '));
    const runningOnly = { ...emptySnapshot(), total: 2, recent: [{ name: 'a', status: 'completed', outcome: 'completed', durationMs: 1 }] };
    const { texts } = harness({ snapshot: runningOnly, alert: { unread: 0 } });
    assert.ok(!texts().includes('No OPS calls observed yet'), 'a non-empty store must not claim emptiness');
});

test('f cycles the filter and resets to the first page', () => {
    const h = harness({ snapshot: { ...emptySnapshot(), total: 1, recent: [{ name: 'a', status: 'completed', outcome: 'completed', durationMs: 1 }] }, alert: { unread: 0 } });
    assert.equal(typeof h.calls.handler, 'function', 'a focused host gets a key handler');
    const before = h.state.current;
    h.calls.handler(h.key('f'));
    assert.notDeepEqual(h.state.current, before, 'f must change the selection');
    assert.equal(h.state.current.page, 0, 'and land on the first page');
    assert.equal(h.state.current.filter, 'running', 'the filters cycle in their declared order');
});

test('modified keys, unknown keys and the ack key keep their own meanings', () => {
    const h = harness({ snapshot: { ...emptySnapshot(), total: 1, recent: [{ name: 'a', status: 'completed', outcome: 'completed', durationMs: 1 }] }, alert: { unread: 1 } });
    const before = JSON.stringify(h.state.current);
    h.calls.handler(h.key('f', { key: { ctrl: true } }));
    assert.equal(JSON.stringify(h.state.current), before, 'a modified key belongs to the host');
    h.calls.handler(h.key('z'));
    assert.equal(JSON.stringify(h.state.current), before, 'an unknown key changes nothing');
    h.calls.handler(h.key('a', { preventDefault() { h.calls.prevented += 1; } }));
    assert.equal(h.calls.acknowledged, 1, 'a asks the attention store to acknowledge');
    assert.equal(h.calls.prevented, 1, 'and consumes the key when the store agrees');
});

test('a running row says it is running and a failed one keeps its unknown effect', () => {
    const snapshot = {
        ...emptySnapshot(), total: 2, running: 1, active: [{ name: 'slow', status: 'running' }],
        recent: [],
    };
    const { texts } = harness({ snapshot, alert: { unread: 0 }, height: 40 });
    const lines = texts();
    assert.ok(lines.includes('  running'), lines.join(' | '));
    assert.ok(!lines.some((line) => line.includes('undefined')), 'a running row has no duration yet: ' + lines.join(' | '));
});

test('an error with an unknown effect is not flattened into a plain error', () => {
    const base = { ...emptySnapshot(), total: 2, errors: 2 };
    const unknown = harness({ snapshot: { ...base, recent: [{ name: 'x', status: 'error', outcome: 'unknown', durationMs: 3 }] }, alert: { unread: 0 }, height: 40 }).texts();
    assert.ok(unknown.some((line) => line.startsWith('  unknown effects')), unknown.join(' | '));
    assert.ok(unknown.includes('  Inspect effects; do not retry blindly'), unknown.join(' | '));
    const plain = harness({ snapshot: { ...base, recent: [{ name: 'x', status: 'error', outcome: 'error', durationMs: 3 }] }, alert: { unread: 0 }, height: 40 }).texts();
    assert.ok(plain.some((line) => line.startsWith('  operation error')), plain.join(' | '));
    assert.ok(!plain.some((line) => line.startsWith('  unknown effects')), plain.join(' | '));
});

test('a box with no room for a row still reports one page, not zero', () => {
    const snapshot = { ...emptySnapshot(), total: 1, recent: [{ name: 'a', status: 'completed', outcome: 'completed', durationMs: 1 }] };
    // Six lines is exactly three header lines plus the three-line footer, so the page counter is
    // visible while the body capacity is zero.
    const lines = harness({ snapshot, alert: { unread: 0 }, height: 6 }).texts();
    assert.ok(lines.some((line) => /\b1\/1\b/u.test(line)), lines.join(' | '));
    for (const height of [0, 1, 2, 5]) {
        const short = harness({ snapshot, alert: { unread: 0 }, height }).texts();
        assert.ok(short.length <= Math.max(0, height), `height ${height}: ${short.length} lines`);
    }
});

test('an unfocused host is never given a key handler', () => {
    const h = harness({ snapshot: emptySnapshot(), alert: { unread: 0 }, focused: false });
    assert.equal(h.calls.handler, undefined);
});
