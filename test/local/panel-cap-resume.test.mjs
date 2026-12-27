/**
 * The append log has a byte ceiling, and the log is also read back on the next host run.
 * Both halves were unasserted: the cap (one bounded marker, events dropped and counted) and the
 * resume (a log already sealed must stay sealed; a log already near the ceiling must seal on the
 * next event instead of appending past it). Getting either wrong is silent -- the panel keeps
 * rendering, the document just stops describing the session.
 *
 * Filesystem, clock and reporter are all injected, so each case is decided by the collector.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { createPanelCollector, PANEL_DEFAULTS } from '../../lib/panel/collect.js';

function memoryIo() {
    const files = new Map();
    const missing = () => Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
    const io = {
        async readFile(file, encoding) {
            if (!files.has(file))
                throw missing();
            const text = files.get(file);
            return encoding === 'utf8' || encoding === 'utf-8' ? text : Buffer.from(text, 'utf8');
        },
        async mkdir() { },
        async appendFile(file, data) { files.set(file, (files.get(file) ?? '') + data); },
        async writeFile(file, data) { files.set(file, data); },
        async rename(from, to) { files.set(to, files.get(from)); files.delete(from); },
        async stat(file) {
            if (!files.has(file))
                throw missing();
            return { size: Buffer.byteLength(files.get(file), 'utf8') };
        },
        async rm(file) { files.delete(file); },
    };
    return {
        io, files,
        text(suffix) {
            for (const [file, value] of files)
                if (file.endsWith(suffix))
                    return value;
            return undefined;
        },
        seed(suffix, value) {
            for (const file of files.keys())
                if (file.endsWith(suffix))
                    files.set(file, value);
        },
        any(suffix) {
            for (const file of files.keys())
                if (file.endsWith(suffix))
                    return file;
            return undefined;
        },
    };
}

const session = (id, cwd) => ({ id, header: { cwd } });
const message = (seq, text) => ({ type: 'user/message', seq, time: 1000 + seq, data: { content: [{ type: 'text', text }] } });
const workspace = (name) => path.resolve('C:/tmp/panel-' + name);
const options = (store, extra = {}) => ({ io: store.io, env: { DSH_HOME: 'C:/dsh-home' }, now: () => 1700000000000, ...extra });
const small = { ...PANEL_DEFAULTS, maxSessionBytes: 600 };
const openHeader = { record: 'open', sessionId: 'x', cwd: 'C:/tmp/panel-x', at: '2026-01-01T00:00:00.000Z' };

test('a log that reaches its byte ceiling is sealed once, and the rest is counted', async () => {
    const store = memoryIo();
    const collector = createPanelCollector(options(store, { config: small }));
    for (let index = 0; index < 40; index += 1)
        collector.observe(session('cap-a', workspace('cap')), message(index, 'x'.repeat(80)));
    await collector.flush();
    const log = store.text('.ndjson');
    assert.ok(log, 'the append log exists');
    assert.equal((log.match(/"record":"capped"/gu) ?? []).length, 1, 'exactly one seal marker');
    assert.ok(Buffer.byteLength(log, 'utf8') <= small.maxSessionBytes + 200, 'the log stays near the ceiling instead of growing with the session');
    await collector.merge('cap-a');
    const document = JSON.parse(store.text('cap-a.json'));
    assert.equal(document.limits.truncated, true, 'the document admits the log was sealed');
    assert.ok(document.limits.droppedEvents > 0, 'and counts what it did not keep');
});

test('a log that was already sealed is never reopened for appending', async () => {
    const store = memoryIo();
    const collector = createPanelCollector(options(store, { config: small }));
    collector.observe(session('was-capped', workspace('capped')), message(0, 'first'));
    await collector.flush();
    store.seed('.ndjson', `${JSON.stringify(openHeader)}\n${JSON.stringify({ record: 'capped', at: '2026-01-01T00:00:00.000Z', limitBytes: 600 })}\n`);
    const before = store.text('.ndjson');
    // A resume is decided when the log is opened: the same instance keeps the sealed state it
    // was created with, so the case has to hand the sealed log to a fresh collector.
    const resumed = createPanelCollector(options(store, { config: small }));
    resumed.observe(session('was-capped', workspace('capped')), message(1, 'after the seal'));
    await resumed.flush();
    assert.equal(store.text('.ndjson'), before, 'a sealed log takes no further events');
    await resumed.merge('was-capped');
    const document = JSON.parse(store.text('was-capped.json'));
    assert.equal(document.limits.truncated, true);
    assert.ok(document.limits.droppedEvents >= 1, 'the refusal is counted, not silent');
});

test('a resumed log close to the ceiling seals on the next event instead of growing past it', async () => {
    const store = memoryIo();
    const collector = createPanelCollector(options(store, { config: small }));
    collector.observe(session('near-cap', workspace('near')), message(0, 'one'));
    await collector.flush();
    const record = { record: 'event', type: 'user/message', seq: 0, text: 'y'.repeat(420), at: '2026-01-01T00:00:00.000Z' };
    store.seed('.ndjson', `${JSON.stringify(openHeader)}\n${JSON.stringify(record)}\n`);
    const resumed = createPanelCollector(options(store, { config: small }));
    resumed.observe(session('near-cap', workspace('near')), message(1, 'z'.repeat(120)));
    await resumed.flush();
    const log = store.text('.ndjson');
    assert.equal((log.match(/"record":"capped"/gu) ?? []).length, 1, 'the recovered size counts towards the ceiling, so the next event seals');
    assert.equal((log.match(/"record":"event"/gu) ?? []).length, 1, 'and the event that would have crossed it is not appended');
    await resumed.merge('near-cap');
    const document = JSON.parse(store.text('near-cap.json'));
    assert.equal(document.limits.truncated, true);
});

test('a reporter that throws cannot stop the capture it reports on', async () => {
    const store = memoryIo();
    const collector = createPanelCollector(options(store, { report: () => { throw new Error('logger is gone'); } }));
    collector.observe(session('no-logger', workspace('logger')), message(1, 'still captured'));
    await collector.flush();
    const log = store.text('.ndjson');
    assert.equal((log.match(/"record":"event"/gu) ?? []).length, 1, 'the event is in the log');
    assert.match(log, /still captured/u, 'and its text is intact');
});

test('after stop the collector starts no new session', async () => {
    const store = memoryIo();
    const collector = createPanelCollector(options(store));
    collector.observe(session('before-stop', workspace('stop')), message(1, 'kept'));
    await collector.stop();
    const sizeAfterStop = collector.size;
    collector.observe(session('after-stop', workspace('stop')), message(2, 'never'));
    await collector.flush();
    assert.equal(collector.size, sizeAfterStop, 'no session is opened after stop');
    assert.equal(store.any('after-stop.ndjson'), undefined, 'and no log is created for it');
    assert.match(store.text('before-stop.ndjson'), /kept/u, 'what was captured before the stop is still there');
});
