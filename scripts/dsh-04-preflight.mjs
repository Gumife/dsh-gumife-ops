#!/usr/bin/env node
/**
 * What must be true before, and again on the day, DSH 0.4 lands.
 *
 * These are the checks that verify.ps1 does not make: it proves the tree is green, this proves
 * the tree is green *in the form 0.4 needs*. Every expectation is one this fork measured
 * (docs/DSH-0.4-LANDING.md), so a failure means the preparation rotted, not that the runner is
 * peculiar. Exit 0 means the static half of 0.4 readiness still holds.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const results = [];
const check = (name, fn) => {
    try { fn(); results.push(['ok', name, '']); }
    catch (error) { results.push(['FAIL', name, String(error?.message ?? error)]); }
};

/** Semver enough for a range with one upper and one lower bound: the only shape this manifest uses. */
export function accepts(range, version) {
    const parse = (v) => {
        const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/u.exec(v);
        if (m === null) throw new Error('unparseable version ' + v);
        return { parts: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] };
    };
    const compare = (a, b) => {
        for (let i = 0; i < 3; i += 1) if (a.parts[i] !== b.parts[i]) return a.parts[i] < b.parts[i] ? -1 : 1;
        // A release outranks any prerelease of itself, which is what puts 0.4.0-0 below 0.4.0.
        if (a.pre === undefined && b.pre === undefined) return 0;
        if (a.pre === undefined) return 1;
        if (b.pre === undefined) return -1;
        return a.pre === b.pre ? 0 : a.pre < b.pre ? -1 : 1;
    };
    return range.split('||').some((alternative) => {
        let lower = null;
        let upper = null;
        let lowerStrict = false;
        let upperStrict = false;
        for (const token of alternative.trim().split(/\s+/u)) {
            const m = /^(>=|<=|>|<|=)?(.+)$/u.exec(token);
            if (m === null) continue;
            const bound = parse(m[2]);
            if (m[1] === '>=' || m[1] === '>') {
                lower = bound;
                lowerStrict = m[1] === '>';
            }
            else if (m[1] === '<=' || m[1] === '<') {
                upper = bound;
                upperStrict = m[1] === '<';
            }
            else if (m[1] === '=' || m[1] === undefined) {
                lower = bound;
                upper = bound;
                lowerStrict = false;
                upperStrict = false;
            }
        }
        const v = parse(version);
        // A bound's strictness is the whole difference between "the version before the release"
        // and "the release": dropping it admits an excluded boundary (>) or refuses an included
        // one (<=), and both read as a correct answer to the caller.
        if (lower !== null) {
            const order = compare(v, lower);
            if (order < 0 || (lowerStrict && order === 0)) return false;
        }
        if (upper !== null) {
            const order = compare(v, upper);
            if (order > 0 || (upperStrict && order === 0)) return false;
        }
        return true;
    });
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
const manifest = JSON.parse(read('package.json'));

if (isMain) check('the DSH range admits 0.4 and refuses 0.5', () => {
    const range = manifest.engines?.dsh;
    if (typeof range !== 'string') throw new Error('engines.dsh is missing');
    for (const v of ['0.3.0-rc.5', '0.4.0-rc.1', '0.4.0']) {
        if (!accepts(range, v)) throw new Error(v + ' is refused by ' + range);
    }
    for (const v of ['0.5.0', '0.5.0-rc.1']) {
        if (accepts(range, v)) throw new Error(v + ' is admitted by ' + range);
    }
});

if (isMain) check('the peer range says the same thing as engines', () => {
    const peer = manifest.peerDependencies?.['@deepseek-ai/dsh'];
    if (peer !== manifest.engines?.dsh) throw new Error('peer ' + peer + ' disagrees with engines ' + manifest.engines?.dsh);
});

if (isMain) check('the cordis peer spans both hosts', () => {
    const range = manifest.peerDependencies?.['@deepseek-ai/cordis'];
    for (const v of ['4.1.0', '4.2.1', '4.3.0']) if (!accepts(range, v)) throw new Error(v + ' is refused by ' + range);
    for (const v of ['4.0.9', '4.4.0']) if (accepts(range, v)) throw new Error(v + ' should be outside ' + range);
});

/**
 * Dot form is the only spelling both cordis versions resolve: 4.3 rewrites every dot to a colon
 * inside ctx.get, and 4.2 has no colon support at all.
 */
if (isMain) check('service keys stay in the form both hosts resolve', () => {
    const source = read('lib/client/index.js');
    for (const key of ['remote.opsSettings', 'remote.dsh-gumife-ops', 'remote.pluginManager']) {
        if (!source.includes("'" + key + "'")) throw new Error('lib/client/index.js no longer looks up ' + key);
    }
    if (/ctx\.get\('remote:/u.test(source)) throw new Error('lib/client/index.js moved a key to the colon form, which 4.2 cannot resolve');
    const bundle = read('lib/client.js');
    for (const key of ['remote.opsSettings', 'remote.pluginManager']) {
        if (!bundle.includes(key)) throw new Error('the generated bundle dropped ' + key + '; run bin/build-client.mjs');
    }
});

if (isMain) check('the plugin imports nothing from the host it would have to resolve at runtime', () => {
    const offenders = [];
    const walk = (dir) => {
        for (const name of readdirSync(join(ROOT, dir))) {
            const rel = dir + '/' + name;
            if (name.endsWith('.js')) {
                const text = read(rel);
                if (/from ['"]@deepseek-ai\//u.test(text)) offenders.push(rel);
            }
        }
    };
    for (const dir of ['lib', 'lib/adapter', 'lib/execution', 'lib/publication']) {
        if (existsSync(join(ROOT, dir))) walk(dir);
    }
    if (offenders.length > 0) throw new Error('runtime imports of host packages: ' + offenders.join(', '));
});

if (isMain) check('every lib export in the manifest points at a file that exists', () => {
    const missing = [];
    const collect = (value) => {
        // A locale entry is a wildcard (./lib/.../locale/*.json), not a literal path.
        if (typeof value === 'string') { if (value.startsWith('./lib/') && !value.includes('*') && !existsSync(join(ROOT, value))) missing.push(value); return; }
        if (value !== null && typeof value === 'object') for (const inner of Object.values(value)) collect(inner);
    };
    collect(manifest.exports);
    if (missing.length > 0) throw new Error('exports point at nothing: ' + missing.join(', '));
});

if (isMain) check('the native worker the tools depend on is built', () => {
    if (!existsSync(join(ROOT, 'native/target/release/dsh-ops-worker.exe'))) {
        throw new Error('native/target/release/dsh-ops-worker.exe is missing; the ops tools cannot serve frames');
    }
});

if (isMain) for (const [status, name, detail] of results) console.log(status.padEnd(4) + '  ' + name + (detail === '' ? '' : '\n      ' + detail));
const failed = results.filter(([status]) => status !== 'ok').length;
if (!isMain) { /* imported for accepts() only */ }
else {
console.log('');
console.log(failed === 0
    ? 'READY: ' + String(results.length) + ' static 0.4 checks hold. Runtime checks are §2 of docs/DSH-0.4-LANDING.md.'
    : 'NOT READY: ' + String(failed) + ' of ' + String(results.length) + ' checks failed.');
process.exitCode = failed === 0 ? 0 : 1;
}
