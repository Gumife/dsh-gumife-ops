/**
 * The panel's own tests drive keys and page state; none of them read a rendered line. So the texts
 * that tell an operator what happened -- the status word, the do-not-retry hint, the
 * undisplayed-details notice, the unknown-effects summary -- could all be wrong while every test
 * stayed green (four mutants proved it: all four survived).
 *
 * This renders the component with the smallest React the component actually uses and reads the
 * strings it hands to the host.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOpsPanel } from '../../lib/tui/panel.js';

const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useSyncExternalStore: (_subscribe, get) => get(),
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
    useMemo: (factory) => factory(),
};
const ui = { Box: 'Box', Text: 'Text' };

function render(snapshot, { height = 20, lang = 'en', alert = null } = {}) {
    const store = { subscribe: () => () => {}, snapshot: () => snapshot };
    const attention = { subscribe: () => () => {}, snapshot: () => alert, acknowledge: () => false };
    const host = { snapshot: () => ({ sessionId: 's1', lang }), focused: false, onKey: () => () => {} };
    const Panel = createOpsPanel(store, attention);
    const element = Panel({ React, ui, host, width: 80, height });
    return element.children.map((child) => (typeof child === 'string' ? child : child.children.join('')));
}

const empty = { total: 0, running: 0, returned: 0, errors: 0, limited: false, business: {}, active: [], recent: [] };

test('a row reports the status word the host actually produced', () => {
    const lines = render({ ...empty, total: 3, returned: 3, recent: [
        { name: 'ops_grep', status: 'completed', outcome: 'completed', durationMs: 12 },
        { name: 'ops_write_file', status: 'error', outcome: 'rejected', durationMs: 5 },
    ] });
    assert.ok(lines.some((line) => line.includes('ops_grep')), lines.join('|'));
    assert.ok(lines.some((line) => line.includes('completed')), 'a completed call says so');
    assert.ok(lines.some((line) => line.includes('operation error')), 'a status of error outranks a rejected outcome');
});

test('an unknown effect keeps its inspection hint instead of reading as a plain error', () => {
    const lines = render({ ...empty, total: 1, errors: 1, recent: [
        { name: 'ops_bash', status: 'error', outcome: 'unknown', durationMs: 7 },
    ] });
    const joined = lines.join('\n');
    assert.match(joined, /unknown effects/u, 'the status word is not flattened');
    assert.match(joined, /Inspect effects; do not retry blindly/u, 'and the operator is told not to retry');
});

test('a body that left something out says so, and a counted omission wins over the generic notice', () => {
    const generic = render({ ...empty, total: 1, returned: 1, recent: [
        { name: 'ops_grep', status: 'completed', outcome: 'completed', durationMs: 3, complete: false },
    ] }).join('\n');
    assert.match(generic, /Result has undisplayed details/u);
    const counted = render({ ...empty, total: 1, returned: 1, recent: [
        { name: 'ops_grep', status: 'completed', outcome: 'completed', durationMs: 3, omitted: 4, complete: false },
    ] }).join('\n');
    assert.match(counted, /Details omitted 4/u);
    assert.doesNotMatch(counted, /Result has undisplayed details/u, 'the counted line replaces the generic one');
});

test('the summary counts unknown effects even when nothing was rejected', () => {
    const joined = render({ ...empty, total: 4, errors: 1, business: { unknown: 2, rejected: 0 } }).join('\n');
    assert.match(joined, /Unknown effects 2/u);
    assert.match(joined, /Returned is not business success/u);
});

test('the same facts read in Chinese when the host language is zh', () => {
    const joined = render({ ...empty, total: 1, returned: 1, recent: [
        { name: 'ops_grep', status: 'completed', outcome: 'completed', durationMs: 3 },
    ] }, { lang: 'zh-CN' }).join('\n');
    assert.match(joined, /当前会话/u);
    assert.match(joined, /完成/u);
});
