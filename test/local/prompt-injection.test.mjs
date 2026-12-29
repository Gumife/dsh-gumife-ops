// The injection layer decides what the model is told. Its four failure modes are silent:
// a late provider result, a swallowed provider error, a duplicate id that overwrites instead of
// refusing, and a context a provider can mutate for everyone after it. None of these throws where
// a consumer would notice, so each one is pinned here rather than left to the five callers.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    PromptProviderError,
    registerStepTailProvider,
    registerSystemSection,
} from '../../lib/prompt-injection/index.js';

/** A minimal host: one agent, one prompt service, and the pre-step hook the module registers. */
function harness() {
    const hooks = new Map();
    const sections = [];
    const ctx = {
        effect: () => () => { },
        on: (name, fn) => { hooks.set(name, fn); return () => hooks.delete(name); },
        get: (name) => (name === 'systemPrompt'
            ? { section: (options) => { sections.push(options); return () => sections.pop(); } }
            : undefined),
    };
    const owner = { effect: () => () => { } };
    const agent = { ctx, session: { id: 'session-injection-test' } };
    // The module's handler takes (payload, next); the host supplies both, so the test does too.
    const preStep = (payload, decision) => hooks.get('agent/pre-step')(payload, async () => decision);
    return { owner, agent, sections, hooks, preStep };
}

const decisionWith = (text) => ({ kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text }] }] });

test('a provider that answers after the abort never reaches the batch', async () => {
    const { owner, agent, preStep } = harness();
    const controller = new AbortController();
    let answer;
    const late = new Promise((resolve) => { answer = resolve; });
    registerStepTailProvider(owner, agent, { id: 'late', revision: '1', provide: () => late });
    const running = preStep({ agent, signal: controller.signal, turn: 1, step: 1 }, decisionWith('original'));
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    answer('this text arrived too late');
    const out = await running;
    assert.equal(out.messages.length, 1, 'the aborted batch keeps only what it already had');
    assert.equal(out.messages[0].content[0].text, 'original');
});

test('a provider that throws is reported with its identity, not swallowed', async () => {
    const { owner, agent, preStep } = harness();
    registerStepTailProvider(owner, agent, { id: 'boom', revision: '7', provide: () => { throw new Error('provider failed'); } });
    await assert.rejects(
        () => preStep({ agent, signal: new AbortController().signal, turn: 1, step: 1 }, decisionWith('original')),
        (error) => error instanceof PromptProviderError
            && error.contributionId === 'boom'
            && error.revision === '7',
    );
});

test('the context handed to a provider cannot be mutated for the providers after it', async () => {
    const { owner, agent, preStep } = harness();
    let refused = false;
    registerStepTailProvider(owner, agent, {
        id: 'mutator', revision: '1',
        provide: (context) => {
            assert.throws(() => { context.messages.push({ role: 'user', content: [] }); }, TypeError);
            refused = true;
            return undefined;
        },
    });
    await preStep({ agent, signal: new AbortController().signal, turn: 1, step: 1 }, decisionWith('original'));
    assert.equal(refused, true, 'the frozen snapshot refused the write');
});

test('a duplicate id is refused rather than shadowing the first registration', () => {
    const { owner, agent } = harness();
    registerStepTailProvider(owner, agent, { id: 'dupe', revision: '1', provide: () => 'first' });
    assert.throws(() => registerStepTailProvider(owner, agent, { id: 'dupe', revision: '2', provide: () => 'second' }), /Duplicate step-tail provider id: dupe/u);
    registerSystemSection(owner, agent, { id: 'section', revision: '1', text: 'hello' });
    assert.throws(() => registerSystemSection(owner, agent, { id: 'section', revision: '2', text: 'again' }), /Duplicate system section id: section/u);
});

test('an empty or blank identity is rejected before anything is registered', () => {
    const { owner, agent } = harness();
    assert.throws(() => registerStepTailProvider(owner, agent, { id: '  ', revision: '1', provide: () => 'x' }), /nonempty/u);
    assert.throws(() => registerStepTailProvider(owner, agent, { id: 'ok', revision: '', provide: () => 'x' }), /nonempty/u);
});