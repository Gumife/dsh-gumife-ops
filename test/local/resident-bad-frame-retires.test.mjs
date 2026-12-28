// A line that is not JSON means the NDJSON contract at that process is already broken: where the
// next frame begins is unknown. The client can still report the answer, but it must not hand the
// same process to the next call. These cases read counters rather than source, so the guarantee
// survives a rewrite of the pool.
import './_isolate-state.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { callWorker, closeResidents } from '../../lib/execution/resident-client.js';

/** A subprocess whose served channel answers every frame with one canned line. */
function fakeSubprocess(answer) {
    const seen = { probe: 0, serve: 0, terminated: 0 };
    return {
        seen,
        spawn(spec) {
            const tag = spec.argv[1];
            if (tag === '--capabilities') {
                seen.probe += 1;
                const text = JSON.stringify({ protocol: 1, serve: true, version: 'test' });
                return {
                    done: Promise.resolve({ exitCode: 0, signal: null }),
                    collected: { stdout: { readFrom: () => ({ text, lossy: false }) }, stderr: { readFrom: () => ({ text: '', lossy: false }) } },
                };
            }
            seen.serve += 1;
            const input = new PassThrough();
            const output = new PassThrough();
            input.on('data', (chunk) => {
                for (const line of chunk.toString('utf8').split('\n')) {
                    if (line.trim() === '') continue;
                    setImmediate(() => output.write(answer + '\n'));
                }
            });
            return {
                stdin: input,
                stdout: output,
                stderr: new PassThrough(),
                done: new Promise(() => {}),
                terminate: () => { seen.terminated += 1; input.destroy(); output.destroy(); },
            };
        },
    };
}

function spec() {
    return { argv: ['fake-worker'], cwd: '.', stdio: { stdin: { data: 'frame' }, stdout: { maxBytes: 4096 } }, graceMs: 1000 };
}

function callOnce(subprocess) {
    return callWorker({ subprocess, binary: 'fake-b', cwd: '.', spec: spec(), input: 'frame', timeoutMs: 5000, graceMs: 100, config: {}, channel: 'file' });
}

test('a non-JSON line is reported, and the process that produced it is terminated', async () => {
    closeResidents();
    const fake = fakeSubprocess('this is not json');
    const result = await callOnce(fake);
    assert.equal(result.invalid, 'json', 'the caller still learns the answer was unreadable');
    assert.equal(fake.seen.terminated, 1, 'the process that broke the contract is terminated');
    assert.equal(fake.seen.serve, 1, 'and only that one was spawned');
    closeResidents();
});

test('the next call does not reuse the retired process', async () => {
    closeResidents();
    const fake = fakeSubprocess('this is not json');
    await callOnce(fake);
    await callOnce(fake);
    assert.equal(fake.seen.serve, 2, 'a fresh process serves the next frame');
    closeResidents();
});

test('a JSON answer that is not an object is treated the same way', async () => {
    closeResidents();
    const fake = fakeSubprocess('[1,2,3]');
    const result = await callOnce(fake);
    assert.equal(result.invalid, 'shape');
    assert.equal(fake.seen.terminated, 1, 'an unreadable shape is as fatal as unreadable JSON');
    closeResidents();
});
