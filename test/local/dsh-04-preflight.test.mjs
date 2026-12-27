// The 0.4 preflight is only worth running if its expectations are the ones this fork measured,
// so the boundaries it depends on are asserted here instead of trusted to stay true.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accepts } from '../../scripts/dsh-04-preflight.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const manifest = JSON.parse(read('package.json'));

test('the range comparator puts a release above its own prereleases', () => {
    assert.equal(accepts('>=0.2.2-rc.1 <0.5.0-0', '0.4.0'), true);
    assert.equal(accepts('>=0.2.2-rc.1 <0.5.0-0', '0.4.0-rc.1'), true);
    assert.equal(accepts('>=0.2.2-rc.1 <0.4.0-0', '0.4.0-rc.1'), false, 'an exclusive upper bound below the release refuses its prereleases');
    assert.equal(accepts('>=0.2.2-rc.1 <0.5.0-0', '0.5.0'), false);
    assert.equal(accepts('>=0.2.2-rc.1 <0.5.0-0', '0.3.0-rc.5'), true);
    assert.equal(accepts('>=4.1.0 <4.4.0-0', '4.0.9'), false);
});

test('the manifest admits both hosts and refuses the one after', () => {
    const range = manifest.engines.dsh;
    assert.equal(manifest.peerDependencies['@deepseek-ai/dsh'], range, 'the peer range must say the same thing as engines');
    for (const v of ['0.3.0-rc.5', '0.4.0-rc.1', '0.4.0']) assert.equal(accepts(range, v), true, v);
    for (const v of ['0.5.0', '0.5.0-rc.1']) assert.equal(accepts(range, v), false, v);
    const cordis = manifest.peerDependencies['@deepseek-ai/cordis'];
    for (const v of ['4.1.0', '4.2.1', '4.3.0']) assert.equal(accepts(cordis, v), true, v);
});

test('the client keeps the dot form, and the bundle agrees with the source', () => {
    const source = read('lib/client/index.js');
    const bundle = read('lib/client.js');
    for (const key of ['remote.opsSettings', 'remote.dsh-gumife-ops', 'remote.pluginManager']) {
        assert.ok(source.includes("'" + key + "'"), 'lib/client/index.js must look up ' + key);
        assert.ok(bundle.includes(key), 'lib/client.js must carry ' + key);
    }
    assert.equal(/ctx\.get\('remote:/u.test(source), false, 'a colon key breaks cordis 4.2.1, which the running host uses');
});

test('a bound means what its operator says: > excludes, <= includes', () => {
    assert.equal(accepts('>1.2.3', '1.2.3'), false, 'a strict lower bound excludes its own version');
    assert.equal(accepts('>1.2.3', '1.2.4'), true);
    assert.equal(accepts('>=1.2.3', '1.2.3'), true, 'an inclusive lower bound admits it');
    assert.equal(accepts('<=1.2.3', '1.2.3'), true, 'an inclusive upper bound admits its own version');
    assert.equal(accepts('<=1.2.3', '1.2.4'), false);
    assert.equal(accepts('<1.2.3', '1.2.3'), false, 'a strict upper bound excludes it');
    assert.equal(accepts('=1.2.3', '1.2.3'), true);
    assert.equal(accepts('=1.2.3', '1.2.4'), false, 'an exact bound is both bounds');
    assert.equal(accepts('1.2.3', '1.2.3'), true, 'a bare version is an exact bound');
    assert.equal(accepts('1.2.3', '1.2.2'), false);
});

test('alternatives are tried one by one, and an unreadable range or version is an error', () => {
    assert.equal(accepts('>=1.0.0 <2.0.0 || >=3.0.0 <4.0.0', '3.5.0'), true, 'the second alternative is reached');
    assert.equal(accepts('>=1.0.0 <2.0.0 || >=3.0.0 <4.0.0', '2.5.0'), false, 'the gap between alternatives is not admitted');
    assert.equal(accepts('>=1.0.0 <2.0.0 || >=3.0.0 <4.0.0', '1.9.9'), true);
    assert.throws(() => accepts('>=1.0.0', 'one.two.three'), /unparseable version/u);
    assert.throws(() => accepts('>=nonsense', '1.0.0'), /unparseable version/u);
    assert.throws(() => accepts('>=1.0.0,', '1.0.1'), /unparseable version/u, 'a trailing comma is part of the token, and an unreadable bound is refused');
});
