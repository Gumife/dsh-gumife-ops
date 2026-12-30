import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTurnStopping } from '../../lib/components/delivery-gate/index.js';
import { sessionGateSwitch } from '../../lib/components/delivery-gate/switch.js';

// Every check is queued and awaited in order: an unawaited assertion would pass after exit.
const checks = [];
const check = (name, fn) => { checks.push({ name, fn }); };

const surfaceOf = (messages) => ({
    id: 'session-optin',
    surface: { nodes: messages.map((_, index) => index + 1) },
    eventAt: (seq) => ({ data: messages[seq - 1] }),
});
const userSays = (text) => ({ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] });
// What the gate itself steers: also role user, which is why the switch cannot read role alone.
const gateSays = (text) => ({ role: 'user', source: { kind: 'dsh-ops:delivery-gate' }, content: [{ type: 'text', text }] });
const assistantSays = (text) => ({ role: 'assistant', content: [{ type: 'text', text }] });

check('a session that never asked is off', () => {
    assert.equal(sessionGateSwitch(surfaceOf([userSays('帮我看看这个天气')])), false);
});
check('an on phrase switches this session on', () => {
    assert.equal(sessionGateSwitch(surfaceOf([userSays('开启交付门')])), true);
});
check('a later off phrase switches it back off', () => {
    assert.equal(sessionGateSwitch(surfaceOf([userSays('开启交付门'), userSays('关闭交付门')])), false);
});
check('order decides, not presence', () => {
    assert.equal(sessionGateSwitch(surfaceOf([userSays('关闭交付门'), userSays('开启交付门')])), true);
});
check('the gate cannot switch itself on', () => {
    assert.equal(sessionGateSwitch(surfaceOf([gateSays('开启交付门')])), false);
});
check('an assistant turn cannot switch it on', () => {
    assert.equal(sessionGateSwitch(surfaceOf([assistantSays('开启交付门')])), false);
});
check('an unreadable surface is off, never on', () => {
    assert.equal(sessionGateSwitch(undefined), false);
    assert.equal(sessionGateSwitch({}), false);
    assert.equal(sessionGateSwitch({ surface: { nodes: [1] }, eventAt: () => { throw new Error('boom'); } }), false);
});

// The integration half: the switch gates execution, not just the message.
const dir = mkdtempSync(join(tmpdir(), 'dsh-gate-optin-'));
writeFileSync(join(dir, 'verify.ps1'), '');
const config = { scripts: ['verify.ps1'], maxRounds: 2, minGapMs: 0, tailChars: 200, timeoutMs: 1000 };
const ctxFor = () => ({
    logger: { debug: () => {} },
    get: (name) => (name === 'workingDirectory' ? { ensure: async () => dir } : undefined),
});
const quiet = () => {};
const runHook = async (agent, run) => {
    const state = new Map();
    await onTurnStopping(ctxFor(), config, state, (k, v) => state.set(k, v), { agent, turn: 1 },
        run, undefined, async () => ({ scope: 'script', digest: 'd' }), quiet);
};
check('an unarmed session never runs the acceptance script', async () => {
    let ran = 0;
    const agent = { id: 'a', session: surfaceOf([userSays('查一下资料')]), steer: () => { throw new Error('must not steer'); } };
    await runHook(agent, async () => { ran += 1; return { ok: true, code: 0, out: '', seconds: 1 }; });
    assert.equal(ran, 0, 'the script ran for a session that never asked for the gate');
});
check('an armed session runs it', async () => {
    let ran = 0;
    const agent = { id: 'a', session: surfaceOf([userSays('开启交付门')]), steer: () => {} };
    await runHook(agent, async () => { ran += 1; return { ok: true, code: 0, out: '', seconds: 1 }; });
    assert.equal(ran, 1, 'the script did not run for a session that asked for the gate');
});

// A decline is an observation. Without these records an empty ledger tail cannot be told
// apart from a gate that never mounted, which is exactly how one afternoon was spent.
const recorder = () => {
    const rows = [];
    return { rows, record: (fields) => { rows.push(fields); return true; } };
};
const stop = async (payload, record, state = new Map()) => onTurnStopping(ctxFor(), config, state,
    (k, v) => state.set(k, v), payload, async () => ({ ok: true, code: 0, out: '', seconds: 1 }),
    undefined, async () => ({ scope: 'script', digest: 'd' }), record);

check('a stop with no agent says so, once', async () => {
    const { rows, record } = recorder();
    const state = new Map();
    await stop({ turn: 1 }, record, state);
    await stop({ turn: 2 }, record, state);
    assert.equal(rows.length, 1, 'the decline was recorded more than once');
    assert.equal(rows[0].verdict, 'skipped');
    assert.equal(rows[0].reason, 'no-agent');
});
check('an aborted stop says so', async () => {
    const { rows, record } = recorder();
    const agent = { id: 'a', session: surfaceOf([userSays('开启交付门')]), steer: () => {} };
    await stop({ agent, turn: 1, signal: { aborted: true } }, record);
    assert.equal(rows[0]?.reason, 'signal-aborted');
});
check('a subagent stop says so', async () => {
    const { rows, record } = recorder();
    const session = { ...surfaceOf([userSays('开启交付门')]), delegationDepth: 1 };
    await stop({ agent: { id: 'b', session, steer: () => {} }, turn: 1 }, record);
    assert.equal(rows[0]?.reason, 'delegated');
});
check('an overlapping stop says so', async () => {
    const { rows, record } = recorder();
    const agent = { id: 'c', session: surfaceOf([userSays('开启交付门')]), steer: () => {} };
    const state = new Map([['session-optin', { rounds: 0, turn: 1, last: null, at: 0, inflight: true }]]);
    await stop({ agent, turn: 1 }, record, state);
    assert.equal(rows[0]?.reason, 'inflight');
});
check('every decline reason is one the sink accepts', async () => {
    const { REASONS } = await import('../../lib/delivery-gate/verdict-log.js');
    for (const reason of ['not-configured', 'no-agent', 'signal-aborted', 'delegated', 'inflight', 'not-opted-in', 'threw'])
        assert.ok(REASONS.includes(reason), reason + ' would be dropped as an unshaped reason');
});
check('a thrown gate keeps its message beside the ledger', async () => {
    const { recordGateError } = await import('../../lib/delivery-gate/verdict-log.js');
    recordGateError('the gate threw', { DSH_OPS_GATE_LOG: join(dir, 'verdicts-threw.jsonl') });
    assert.ok(readFileSync(join(dir, 'last-error.txt'), 'utf8').includes('the gate threw'));
});

let failed = 0;
for (const { name, fn } of checks) {
    try {
        await fn();
        console.log('ok   ' + name);
    }
    catch (error) {
        failed += 1;
        console.log('FAIL ' + name + ': ' + (error && error.message));
    }
}
if (failed > 0) {
    console.log(failed + ' failed');
    process.exit(1);
}
console.log(checks.length + ' passed');
