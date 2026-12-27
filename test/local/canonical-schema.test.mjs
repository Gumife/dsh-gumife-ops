/**
 * The published output schema is the only thing an agent reads before calling a tool. Two
 * decisions here had no assertion at all: an unknown tool is supposed to throw rather than
 * publish an empty shape, and each branch is supposed to add the rows that branch returns.
 * A schema without items is not a small omission -- the caller cannot read what comes back.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalOutput } from '../../lib/projections/ptc/canonical-schema.js';

test('an unknown tool has no schema, and asking for one says which tool', () => {
    assert.throws(() => canonicalOutput('no_such_tool'), /Missing canonical schema: no_such_tool/);
});

test('every published schema carries the paging reference fields', () => {
    const out = canonicalOutput('glob');
    assert.ok(out.properties.reference, 'the paging reference is merged into every schema');
    assert.ok(out.properties.referenceRoot, 'and so is its root');
});

test('glob publishes the two shapes it can return', () => {
    const out = canonicalOutput('glob');
    assert.equal(out.properties.items.type, 'array', 'glob returns rows');
    assert.match(String(out.properties.items.description ?? ''), /paths \(default\)/, 'and says which shape is the default');
});

test('inspect_local_file keeps a complete page textual and its rows separate', () => {
    const out = canonicalOutput('inspect_local_file');
    assert.equal(out.properties.items.type, 'array');
    assert.match(String(out.properties.text.description ?? ''), /Complete pages only/);
    assert.equal(out.properties.path.type, 'string');
});

test('read_files publishes a page whose items are rows', () => {
    const out = canonicalOutput('read_files');
    assert.equal(out.properties.items.type, 'array');
    const page = out.properties.items.items;
    assert.equal(page.type, 'object', 'each page carries a row object');
    assert.equal(page.properties.items.type, 'array', 'and that page carries its own row list');
    assert.equal(page.properties.path.type, 'string', 'a page names the file it came from');
});
