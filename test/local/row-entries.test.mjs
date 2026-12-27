// Every row DSH loads sits in the export map, and a row that stops exporting the shape the
// host expects disappears from the profile without an error. The imports below are the only
// thing here that can catch a renamed export or a moved module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** Row modules are the export-map entries pointing at lib/components/<row>/index.js. */
function rowTargets() {
    const out = [];
    for (const specifier of Object.values(manifest.exports ?? {})) {
        const target = typeof specifier === 'string' ? specifier : specifier?.default;
        if (typeof target !== 'string') continue;
        const match = /^\.\/([a-z-]+) -> /.exec(target);
        if (target.startsWith('./lib/components/') && target.endsWith('/index.js')) out.push(target);
    }
    return [...new Set(out)].sort();
}

const targets = rowTargets();

test('the export map names row modules, and every one of them loads', async () => {
    assert.ok(targets.length >= 8, 'expected the eight row entries, found ' + String(targets.length));
    for (const target of targets) {
        const module = await import(pathToFileURL(join(root, target)).href);
        assert.equal(typeof module.name, 'string', target + ' must name the row');
        assert.ok(module.name.startsWith('dsh-ops'), target + ' names ' + module.name);
        if ('apply' in module) assert.equal(typeof module.apply, 'function', target + ' apply must be callable');
    }
});

test('a removed row says so out loud instead of vanishing', async () => {
    const row = await import(pathToFileURL(join(root, 'lib/components/background/index.js')).href);
    const said = [];
    const originalWarn = console.warn;
    const originalFlag = process.env.DSH_OPS_LEGACY_ROWS;
    console.warn = (message) => said.push(String(message));
    try {
        // No context at all: the row cannot consult the bundle state, so it must warn.
        row.apply(null, {});
        assert.equal(said.length, 1);
        assert.match(said[0], /was removed in this version/);
        assert.match(said[0], /Delete this row from the profile configuration/);

        // With the legacy switch on, retired() stands aside and the removal message reaches
        // the host logger instead of the console. Without the switch the answer depends on
        // whether the saved rows were merged, so only the message is asserted below.
        said.length = 0;
        process.env.DSH_OPS_LEGACY_ROWS = '1';
        row.apply({ logger: { warn: (message) => said.push(String(message)) } }, {});
        assert.equal(said.length, 1);
        assert.match(said[0], /was removed in this version/);
    }
    finally {
        console.warn = originalWarn;
        if (originalFlag === undefined) delete process.env.DSH_OPS_LEGACY_ROWS;
        else process.env.DSH_OPS_LEGACY_ROWS = originalFlag;
    }
});

test('a retired row complains about the row either way, never silently', async () => {
    const row = await import(pathToFileURL(join(root, 'lib/components/background/index.js')).href);
    const said = [];
    const originalWarn = console.warn;
    console.warn = (message) => said.push(String(message));
    try {
        row.apply({ logger: { warn: (message) => said.push(String(message)) } }, {});
    }
    finally {
        console.warn = originalWarn;
    }
    assert.equal(said.length, 1, 'one message, from whichever sink the bundle state selects');
    assert.match(said[0], /(was removed in this version|is retired)/);
    assert.match(said[0], /dsh-ops/);
});

test('the hide-official row forwards the real apply, it does not wrap it', async () => {
    const row = await import(pathToFileURL(join(root, 'lib/components/hide-official/index.js')).href);
    const owner = await import(pathToFileURL(join(root, 'lib/official-tool-hiding.js')).href);
    assert.equal(row.apply, owner.apply, 'the row must export the same function identity');
    // settingsConfig returns the schema object itself, not a factory: what the host needs is
    // a present schema, and asserting the constructor would pin an implementation detail.
    assert.ok(row.Config !== undefined && row.Config !== null, 'the row carries a Config schema');
});
