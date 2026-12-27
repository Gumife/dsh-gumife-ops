/**
 * The dedup state machine decides whether a repeated read may be answered with a notice instead
 * of the file. Its only test until now was a source-text count of `ctx.on(` -- the shape of the
 * subscriptions, not the behaviour behind them. These drive the real seam: a fake scope records
 * the handlers, a real temp file supplies the evidence, and every case ends by asking the same
 * question -- does the second read still earn a notice? -- after one specific event.
 *
 * Establishing the notice takes the whole loop: the read is recorded (`tools/result`), the
 * recorded message id is attached (`session/event`), and the provider request is compared to it
 * (`llm/stream`). Every helper below is that loop, with one fact the caller can vary.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createNativeReadDedup } from '../../lib/projections/native/read-dedup.js';
import { exactJson } from '../../lib/projections/native/read-observation.js';

const dir = mkdtempSync(join(tmpdir(), 'ops-read-dedup-'));
const file = join(dir, 'note.txt');
// The notice is only offered when it is shorter than the body, and a body is only shorter after
// the numbered lines are stripped. A one-line fixture can never reach the notice: the loop is
// real, the bytes are not.
const LINES = Array.from({ length: 20 }, (_, index) => 'alpha-' + (index + 1));
const content = LINES.join('\n') + '\n';
writeFileSync(file, content, 'utf8');
const bytes = Buffer.byteLength(content, 'utf8');
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

const READ = 'ops_inspect_local_file';

function scope() {
    const handlers = new Map();
    const ctx = { on(event, handler) { handlers.set(event, handler); return () => handlers.delete(event); } };
    return { ctx, handlers };
}

function agentFor(session) {
    return { session };
}

function sessionFor(id = 'session-1', generationValue = 0) {
    return { id, surface: { contentGeneration: generationValue } };
}

function toolFor(name = READ) {
    return { name, output: { render: (_args, value) => [{ type: 'text', text: value.items.map(item => item.line + ' | ' + item.text).join('\n') }] } };
}

function valueFor() {
    return {
        status: 'completed', revision: 'a'.repeat(64), bytes,
        items: LINES.map((text, index) => ({ path: file, line: index + 1, text })),
    };
}

function callFor({ callId = 'c1', token = 't1', agent, name = READ, args = { files: [file] } } = {}) {
    const value = valueFor();
    const result = { isError: false, value, content: toolFor(name).output.render({}, value) };
    return { exec: { name, parent: undefined, agent, token, callId, arguments: args, signal: { aborted: false } }, result };
}

/** Record one read exactly as the host does: finalize, tools/result, session/event, llm/stream. */
async function record(handlers, agent, session, { callId = 'c1', messageId = 'm1', result } = {}) {
    const call = callFor({ callId, agent });
    const settled = result ?? call.result;
    handlers.get('tools/result')(call.exec, settled);
    handlers.get('session/event')(session, {
        type: 'tool/result',
        data: { message: { id: messageId, role: 'tool', isError: false, toolCallId: callId,
            source: { kind: 'tool', callId }, content: settled.content } },
    });
    await drain(handlers.get('llm/stream')({ sessionId: session.id, signal: { aborted: false },
        messages: [
            { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'tool-call', id: callId, name: READ, arguments: JSON.stringify({ files: [file] }) }] },
            { id: messageId, role: 'tool', isError: false, toolCallId: callId, source: { kind: 'tool', callId }, content: settled.content },
        ] }, () => emptyStream()));
    return call;
}

async function* emptyStream() {
    yield { type: 'finish', reason: { kind: 'stop' } };
}

async function drain(iterator) {
    for await (const chunk of iterator)
        void chunk;
}

async function harness() {
    const { ctx, handlers } = scope();
    const session = sessionFor();
    const agent = agentFor(session);
    const tool = toolFor();
    const dedup = createNativeReadDedup(ctx);
    const wrapped = dedup.wrap(tool);
    return { handlers, session, agent, tool, dedup, wrapped };
}

/** Establish the notice, then return whether a second read of the same file still earns it. */
async function noticeAfter(perturb) {
    const h = await harness();
    const first = callFor({ agent: h.agent, callId: 'c1' });
    h.wrapped.finalizeContent(first.exec, first.result);
    await record(h.handlers, h.agent, h.session);
    await perturb(h);
    const again = callFor({ agent: h.agent, callId: 'c9' });
    return h.wrapped.finalizeContent(again.exec, again.result);
}

test('a repeated read of an unchanged file is answered with a notice', async () => {
    const noticed = await noticeAfter(() => undefined);
    assert.ok(Array.isArray(noticed) && noticed.length === 1, JSON.stringify(noticed));
    assert.equal(noticed[0].type, 'text');
    assert.match(noticed[0].text, /Unchanged file range/u);
    assert.match(noticed[0].text, /c1/u, 'the notice names the call the body came from');
    assert.match(noticed[0].text, /m1/u);
});

test('a mutating call in between drops the evidence', async () => {
    const noticed = await noticeAfter(({ handlers, agent }) => {
        const call = callFor({ agent, callId: 'w1', name: 'ops_write_file' });
        handlers.get('tools/result')(call.exec, call.result);
    });
    assert.equal(noticed, undefined);
});

test('a sandbox mode change drops the evidence', async () => {
    const noticed = await noticeAfter(({ handlers, session }) => {
        handlers.get('session/event')(session, { type: 'sandbox/mode', data: {} });
    });
    assert.equal(noticed, undefined);
});

test('a content generation change drops the evidence', async () => {
    const noticed = await noticeAfter(({ session }) => { session.surface.contentGeneration = 1; });
    assert.equal(noticed, undefined);
});

test('a disposed agent drops the evidence', async () => {
    const noticed = await noticeAfter(({ handlers, agent }) => {
        handlers.get('agent/disposed')({ agent });
    });
    assert.equal(noticed, undefined);
});

test('reusing a call id drops the evidence instead of trusting it twice', async () => {
    // A second result for a call id already recorded means the host saw two results for one call.
    // The second body is not evidence for the first, and neither is the first for it: the whole
    // agent's record is dropped. Reaching this branch needs a fresh token, or the pending map has
    // nothing to compare and the read never gets that far.
    const noticed = await noticeAfter(({ handlers, agent, wrapped }) => {
        // Same call id, different arguments: the key misses, so this read is compared again
        // instead of being answered from memory -- which is what makes it reach the record check.
        const repeat = callFor({ agent, callId: 'c1', token: 't2', args: { files: [file], offset: 1 } });
        // The notice is answered from memory at this point -- the duplicate is only visible once
        // the second result lands, which is where the record has to be dropped.
        wrapped.finalizeContent(repeat.exec, repeat.result);
        handlers.get('tools/result')(repeat.exec, repeat.result);
    });
    assert.equal(noticed, undefined);
});

test('a result the provider never echoed is not evidence', async () => {
    const h = await harness();
    const call = callFor({ agent: h.agent, callId: 'c1' });
    h.wrapped.finalizeContent(call.exec, call.result);
    // The tool ran, but what reached the provider is not what this renderer produced: a later
    // policy rewrote it. Recording that body would let the rewrite be replayed as file content.
    const rewritten = { ...call.result, content: [{ type: 'text', text: 'rewritten by a later policy' }] };
    h.handlers.get('tools/result')(call.exec, rewritten);
    const later = callFor({ agent: h.agent, callId: 'c2' });
    assert.equal(h.wrapped.finalizeContent(later.exec, later.result), undefined);
});

test('a call id longer than the bound is refused before anything is recorded', async () => {
    const h = await harness();
    const long = callFor({ agent: h.agent, callId: 'x'.repeat(257) });
    assert.equal(h.wrapped.finalizeContent(long.exec, long.result), undefined, 'a call that cannot be named is not answered from memory');
    h.handlers.get('tools/result')(long.exec, long.result);
    const later = callFor({ agent: h.agent, callId: 'c2' });
    assert.equal(h.wrapped.finalizeContent(later.exec, later.result), undefined, 'and nothing was recorded to answer a later read');
});

test('only a read tool is wrapped, and a tool with its own finalizer is left alone', () => {
    const { ctx } = scope();
    const dedup = createNativeReadDedup(ctx);
    const other = toolFor('ops_grep');
    assert.equal(dedup.wrap(other), other, 'a tool this projection does not observe is untouched');
    const owned = { ...toolFor(), finalizeContent: () => 'mine' };
    assert.equal(dedup.wrap(owned), owned, 'an existing finalizer wins');
});

test('a scope without on() gets pass-through wrapping instead of a crash', () => {
    const dedup = createNativeReadDedup({});
    const tool = toolFor();
    assert.equal(dedup.wrap(tool), tool);
    dedup.dispose();
});
