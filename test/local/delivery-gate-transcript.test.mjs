/**
 * The gate reads its arming signal from the session transcript, which is not a public interface.
 * These cases pin the three things that make that safe: the path it derives, the frames it can
 * decode, and the fact that anything unreadable ends in "no evidence" rather than "armed".
 */
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import { onTurnStopping } from '../../lib/components/delivery-gate/index.js';
import { sessionWroteWorkspace, tailEvents, transcriptPath, workspaceSlug, wroteWorkspace } from '../../lib/delivery-gate/transcript.js';

const frame = (events) => Buffer.concat(events.map((event) => zlib.zstdCompressSync(Buffer.from(JSON.stringify(event) + String.fromCharCode(10)))));
const toolCall = (name, time = 1000) => ({ type: 'tool/abc', seq: 1, time, data: { name, arguments: {} } });

test('the workspace slug joins the path the way DSH names the directory', () => {
    assert.equal(workspaceSlug('E:\\fake-ws'), '--E-fake-ws--');
    assert.equal(workspaceSlug('C:/a/b'), '--C-a-b--');
    assert.equal(workspaceSlug('E:\\fake-ws\\'), '--E-fake-ws--');
});

test('the transcript path is built from the slug and the session id', () => {
    const p = transcriptPath('E:\\fake-ws', 'session-1', { DSH_HOME: 'C:\\fake-home' });
    assert.equal(p, path.join('C:\\fake-home', 'sessions', '--E-fake-ws--', 'session-1', 'session.v4.jsonl.zstd'));
    assert.equal(transcriptPath('', 'session-1', {}), undefined);
    assert.equal(transcriptPath('E:\\x', '', {}), undefined);
});

test('trailing frames decode, and a broken one is skipped', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-transcript-'));
    const file = path.join(dir, 'session.v4.jsonl.zstd');
    const good = frame([toolCall('write'), { type: 'user/message', seq: 2, time: 2000, data: {} }]);
    writeFileSync(file, Buffer.concat([good, Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3])]));
    const events = tailEvents(file);
    assert.deepEqual(events.map((event) => event.type), ['tool/abc', 'user/message']);
});

test('only a write tool counts, and only after the given time', () => {
    assert.equal(wroteWorkspace([toolCall('write')]), true);
    assert.equal(wroteWorkspace([toolCall('ops_edit_file')]), true);
    assert.equal(wroteWorkspace([toolCall('ops_bash')]), false, 'a shell call is how this workspace is read and tested');
    assert.equal(wroteWorkspace([toolCall('write', 100)]), true);
    assert.equal(wroteWorkspace([toolCall('write', 100)], 500), false, 'a write before the last run is not new evidence');
    assert.equal(wroteWorkspace([{ type: 'user/message', time: 9999, data: { name: 'write' } }]), false, 'a message is not a tool call');
});

test('a session with no transcript has no evidence', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'dsh-home-'));
    const saved = process.env.DSH_HOME;
    process.env.DSH_HOME = home;
    try {
        assert.equal(sessionWroteWorkspace('E:\\nowhere', 'session-x'), false);
    }
    finally {
        if (saved === undefined)
            delete process.env.DSH_HOME;
        else
            process.env.DSH_HOME = saved;
    }
});

test('the gate runs for a session whose transcript shows a write', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'dsh-home-'));
    const workspace = mkdtempSync(path.join(tmpdir(), 'dsh-ws-'));
    writeFileSync(path.join(workspace, 'verify.ps1'), '');
    const sessionId = 'session-wrote';
    const dir = path.join(home, 'sessions', workspaceSlug(workspace), sessionId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), frame([toolCall('write')]));
    const saved = process.env.DSH_HOME;
    process.env.DSH_HOME = home;
    try {
        let ran = 0;
        const records = [];
        const ctx = {
            logger: { debug: () => {} },
            get: (name) => (name === 'workingDirectory' ? { ensure: async () => workspace } : undefined),
        };
        const agent = { id: 'a', session: { id: sessionId, surface: { nodes: [] } } };
        const config = { scripts: ['verify.ps1'], maxRounds: 2, minGapMs: 0, tailChars: 200, timeoutMs: 1000 };
        await onTurnStopping(ctx, config, new Map(), () => {}, { agent, turn: 1 },
            async () => { ran += 1; return { ok: true, code: 0, out: '', seconds: 1 }; },
            undefined, async () => ({ scope: 'script', digest: 'd' }), (fields) => records.push(fields));
        assert.equal(ran, 1, 'the write evidence did not arm the gate');
    }
    finally {
        if (saved === undefined)
            delete process.env.DSH_HOME;
        else
            process.env.DSH_HOME = saved;
    }
});

test('a session that only read the workspace is declined by name', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'dsh-home-'));
    const workspace = mkdtempSync(path.join(tmpdir(), 'dsh-ws-'));
    writeFileSync(path.join(workspace, 'verify.ps1'), '');
    const sessionId = 'session-read';
    const dir = path.join(home, 'sessions', workspaceSlug(workspace), sessionId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), frame([toolCall('ops_bash')]));
    const saved = process.env.DSH_HOME;
    process.env.DSH_HOME = home;
    try {
        let ran = 0;
        const records = [];
        const ctx = {
            logger: { debug: () => {} },
            get: (name) => (name === 'workingDirectory' ? { ensure: async () => workspace } : undefined),
        };
        const agent = { id: 'a', session: { id: sessionId, surface: { nodes: [] } } };
        const config = { scripts: ['verify.ps1'], maxRounds: 2, minGapMs: 0, tailChars: 200, timeoutMs: 1000 };
        await onTurnStopping(ctx, config, new Map(), () => {}, { agent, turn: 1 },
            async () => { ran += 1; return { ok: true, code: 0, out: '', seconds: 1 }; },
            undefined, async () => ({ scope: 'script', digest: 'd' }), (fields) => records.push(fields));
        assert.equal(ran, 0, 'a read-only session ran the acceptance');
        assert.deepEqual(records.map((fields) => fields.reason), ['no-write-evidence']);
    }
    finally {
        if (saved === undefined)
            delete process.env.DSH_HOME;
        else
            process.env.DSH_HOME = saved;
    }
});
