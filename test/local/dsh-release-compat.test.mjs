// The plugin declares which DSH releases it runs on, and DSH refuses the whole bundle
// when the range misses, so the range has to name the 0.4 line before that line ships.
// Service keys stay in the dot form: cordis 4.3 normalises every dot to a colon inside
// get(), while 4.2.1 has no colon handling at all, so the dot is the only spelling both
// accept. Writing the colon here would run on 0.4 and silently blank the panel on 0.3.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1'));
const root = path.resolve(here, '../..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const manifest = JSON.parse(read('package.json'));

/** SemVer identifiers compared as semver orders them: numeric numerically, others lexically. */
function compareIdentifiers(a, b) {
    const an = /^\d+$/.test(a), bn = /^\d+$/.test(b);
    if (an && bn) return Number(a) - Number(b);
    if (an) return -1;
    if (bn) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Compare two versions: the release triple, then prerelease precedence (a release outranks its prereleases). */
function compare(left, right) {
    const [lv, lp] = left.split('-');
    const [rv, rp] = right.split('-');
    const l = lv.split('.').map(Number), r = rv.split('.').map(Number);
    for (let i = 0; i < 3; i += 1) if (l[i] !== r[i]) return l[i] - r[i];
    if (lp === undefined) return rp === undefined ? 0 : 1;
    if (rp === undefined) return -1;
    const la = lp.split('.'), ra = rp.split('.');
    for (let i = 0; i < Math.max(la.length, ra.length); i += 1) {
        if (la[i] === undefined) return -1;
        if (ra[i] === undefined) return 1;
        const d = compareIdentifiers(la[i], ra[i]);
        if (d !== 0) return d;
    }
    return 0;
}

/** The declarations use one shape: an inclusive floor and an exclusive ceiling. */
function accepts(range, version) {
    const parts = range.trim().split(/\s+/);
    for (const part of parts) {
        if (part.startsWith('>=')) { if (compare(version, part.slice(2)) < 0) return false; }
        else if (part.startsWith('<')) { if (compare(version, part.slice(1)) >= 0) return false; }
        else throw new Error('unexpected range term: ' + part);
    }
    return true;
}

test('the declaration accepts every release this fork was tested on and the next one', () => {
    const range = manifest.engines.dsh;
    for (const v of ['0.2.2-rc.1', '0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0']) {
        assert.equal(accepts(range, v), true, range + ' must accept ' + v);
    }
    for (const v of ['0.2.1', '0.2.2-alpha.2', '0.5.0-0', '0.5.0-rc.1', '1.0.0']) {
        assert.equal(accepts(range, v), false, range + ' must refuse ' + v);
    }
});

test('the cordis peer range spans the versions the accepted DSH releases vendor', () => {
    const range = manifest.peerDependencies['@deepseek-ai/cordis'];
    for (const v of ['4.1.0', '4.2.1', '4.3.0']) assert.equal(accepts(range, v), true, v);
    for (const v of ['4.0.9', '4.4.0']) assert.equal(accepts(range, v), false, v);
});

test('client service keys stay in the dot form the running host resolves', () => {
    const source = read('lib/client/index.js');
    for (const key of ['remote.opsSettings', 'remote.dsh-gumife-ops', 'remote.pluginManager']) {
        assert.ok(source.includes(key), 'lib/client/index.js must look up ' + key);
    }
    for (const rel of ['lib/client/index.js', 'lib/client.js']) {
        const text = read(rel);
        const colon = text.match(/['\"]remote:[A-Za-z]/g) ?? [];
        assert.deepEqual(colon, [], rel + ' uses a colon key that cordis 4.2.1 cannot resolve');
    }
});