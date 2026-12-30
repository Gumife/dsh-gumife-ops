/**
 * The loaded set lives in memory and a restart empties it, so the names are kept on disk. The store
 * must be boring: read back what was written, isolate sessions, stay bounded, and never throw at a
 * caller whose load is otherwise fine.
 */
import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { MAX_NAMES, MAX_SESSIONS, remember, remembered, storePath } from '../../lib/ptc/selection-store.js';

const home = () => ({ DSH_HOME: mkdtempSync(path.join(tmpdir(), 'dsh-sel-')) });

test('what a session remembered comes back, and only for that session', () => {
    const env = home();
    assert.equal(remember('s1', ['glob', 'stat'], env), true);
    assert.deepEqual(remembered('s1', env), ['glob', 'stat']);
    assert.deepEqual(remembered('s2', env), []);
    remember('s2', ['grep'], env);
    assert.deepEqual(remembered('s1', env), ['glob', 'stat'], 'another session must not disturb this one');
});

test('repeating a name keeps one copy and the newest keep their order', () => {
    const env = home();
    remember('s', ['glob', 'stat', 'glob'], env);
    assert.deepEqual(remembered('s', env), ['glob', 'stat']);
});

test('one session keeps at most MAX_NAMES names', () => {
    const env = home();
    const many = Array.from({ length: MAX_NAMES + 5 }, (_, index) => 'api' + index);
    remember('s', many, env);
    const kept = remembered('s', env);
    assert.equal(kept.length, MAX_NAMES);
    assert.deepEqual(kept, many.slice(-MAX_NAMES), 'the oldest names fall off first');
});

test('the file keeps at most MAX_SESSIONS sessions', () => {
    const env = home();
    for (let index = 0; index < MAX_SESSIONS + 3; index += 1)
        remember('session-' + index, ['glob'], env);
    assert.deepEqual(remembered('session-0', env), [], 'the oldest session was dropped');
    assert.deepEqual(remembered('session-' + (MAX_SESSIONS + 2), env), ['glob']);
});

test('an unreadable or malformed file reads as nothing remembered', () => {
    const env = home();
    remember('s', ['glob'], env);
    writeFileSync(storePath(env), 'not json');
    assert.deepEqual(remembered('s', env), []);
    writeFileSync(storePath(env), '[1,2,3]');
    assert.deepEqual(remembered('s', env), []);
});

test('a session id that is not a name is refused without throwing', () => {
    const env = home();
    assert.deepEqual(remembered(undefined, env), []);
    assert.equal(remember('', ['glob'], env), false);
});

test('a hand-written list longer than the cap still reads back capped', () => {
    const env = home();
    remember('s', ['glob'], env);
    const many = Array.from({ length: MAX_NAMES + 40 }, (_, index) => 'hand' + index);
    writeFileSync(storePath(env), JSON.stringify({ s: many }));
    const kept = remembered('s', env);
    assert.equal(kept.length, MAX_NAMES, 'the writer is not the only way in, so the reader enforces it too');
    assert.deepEqual(kept, many.slice(-MAX_NAMES));
});
