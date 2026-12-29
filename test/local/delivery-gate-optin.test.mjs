import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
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