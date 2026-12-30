/** The environment a child process inherits is untrusted surface: it reaches a transcript. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubReason, scrubbedEnv } from '../../lib/execution/child-env.js';

test('credentials are removed by name, by prefix, and by shape', () => {
    assert.equal(scrubReason('OPENAI_API_KEY'), 'secret');
    assert.equal(scrubReason('GITHUB_TOKEN'), 'secret');
    assert.equal(scrubReason('my_secret_thing'), 'secret');
    assert.equal(scrubReason('DB_PASS'), 'secret');
    assert.equal(scrubReason('DSH_TOKEN'), 'secret', 'every other DSH_ variable is a credential');
    assert.equal(scrubReason('HTTPS_PROXY', 'http://user:pw@proxy:8080'), 'secret', 'credentials inside the value');
    assert.equal(scrubReason('DATABASE_URL', 'Server=db;Password=hunter2'), 'secret');
});

test('interpreter hijacks are removed even though they are not secrets', () => {
    assert.equal(scrubReason('NODE_OPTIONS'), 'exec');
    assert.equal(scrubReason('BASH_ENV'), 'exec');
    assert.equal(scrubReason('LD_PRELOAD'), 'exec');
    assert.equal(scrubReason('GIT_SSH_COMMAND'), 'exec');
    assert.equal(scrubReason('BASH_FUNC_evil%%'), 'exec');
});

test('ordinary variables and this plugin\u2019s own state directories survive', () => {
    for (const name of ['PATH', 'HOME', 'TEMP', 'SystemRoot', 'PWD', 'TERM'])
        assert.equal(scrubReason(name, 'value'), undefined, name);
    assert.equal(scrubReason('DSH_OPS_PUBLICATION_LOG', 'C:/tmp/p.jsonl'), undefined, 'our own state directories');
    const env = scrubbedEnv({ PATH: 'x', OPENAI_API_KEY: 'k', DSH_OPS_PUBLICATION_LOG: 'p', DSH_TOKEN: 't', NODE_OPTIONS: '--x' });
    assert.deepEqual(Object.keys(env).sort(), ['DSH_OPS_PUBLICATION_LOG', 'PATH']);
});

test('paths that make an interpreter load unwanted code are stripped too', () => {
    const env = scrubbedEnv({
        PYTHONPATH: '/tmp/evil', NODE_PATH: '/tmp/evil', LD_LIBRARY_PATH: '/tmp/evil',
        PYTHONHOME: '/tmp/evil', GIT_CONFIG_GLOBAL: '/tmp/evil', GIT_CONFIG_COUNT: '1',
        NODE_OPTIONS: '--inspect', PYTHONSTARTUP: '/tmp/evil',
        PATH: '/usr/bin', HOME: '/home/someone',
    });
    for (const name of ['PYTHONPATH', 'NODE_PATH', 'LD_LIBRARY_PATH', 'PYTHONHOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_COUNT', 'NODE_OPTIONS', 'PYTHONSTARTUP'])
        assert.equal(env[name], undefined, name + ' must not reach the child');
    assert.equal(env.PATH, '/usr/bin');
    assert.equal(env.HOME, '/home/someone');
});

test('a DSH_OPS_ name that looks like a credential is still a credential', () => {
    // The prefix exception exists so nested tools find their state directory, not so a
    // token survives just because someone spelled it with the plugin prefix.
    assert.equal(scrubbedEnv({ DSH_OPS_API_KEY: 'x' }).DSH_OPS_API_KEY, undefined);
    assert.equal(scrubbedEnv({ DSH_OPS_PUBLICATION_LOG: '/tmp/log' }).DSH_OPS_PUBLICATION_LOG, '/tmp/log');
});
