// `scripts/suite-files.mjs` decides which suites run. If it silently returns fewer files, the
// gate runs fewer tests and still reports green; if it keeps a name that is gone, node reports a
// missing module and the run looks like a test failure. Both halves take their file-system
// answers as parameters, so every rule can be driven red without losing a race on purpose.
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { isSuiteFile, listSuites, stillPresent } from '../../scripts/suite-files.mjs';

const asFile = () => ({ isFile: () => true });
const asDir = () => ({ isFile: () => false });
const throws = () => { throw new Error('ENOENT'); };

test('a regular file is a suite file', () => {
    assert.equal(isSuiteFile('/x/a.test.mjs', asFile), true);
});

// A directory whose name ends in .test.mjs is not a suite: node would fail on it, and the failure
// would read as a test result.
test('a directory is not a suite file, whatever it is called', () => {
    assert.equal(isSuiteFile('/x/a.test.mjs', asDir), false);
});

test('a path that cannot be stat-ed is not a suite file', () => {
    assert.equal(isSuiteFile('/x/gone.test.mjs', throws), false);
});

test('only .test.mjs names are listed, sorted, and joined onto the directory', () => {
    const stat = (full) => (full.endsWith('.test.mjs') ? asFile() : asDir());
    const listed = listSuites('/suites', stat, () => ['b.test.mjs', 'a.test.mjs', 'notes.md', 'c.mjs']);
    assert.deepEqual(listed, [join('/suites', 'a.test.mjs'), join('/suites', 'b.test.mjs')]);
});

test('a name that ends in .test.mjs but is not a file is dropped from the list', () => {
    const listed = listSuites('/suites', (full) => (full.includes('real') ? asFile() : asDir()), () =>
        ['real.test.mjs', 'pretend.test.mjs']);
    assert.deepEqual(listed, [join('/suites', 'real.test.mjs')]);
});

test('a directory that cannot be read lists nothing instead of throwing', () => {
    assert.deepEqual(listSuites('/no/such/dir', asFile), []);
});

test('stillPresent keeps the original order and drops only what is gone', () => {
    const files = ['/s/a.test.mjs', '/s/b.test.mjs', '/s/c.test.mjs'];
    const present = (full) => full !== '/s/b.test.mjs';
    assert.deepEqual(stillPresent(files, present), ['/s/a.test.mjs', '/s/c.test.mjs']);
});

// A list function that returns nothing would satisfy every rule above; this asks the real
// directory, so an empty answer cannot pass.
test('the real test directory yields a substantial list of suite files', () => {
    const listed = listSuites(new URL('../../test/local', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1'));
    assert.ok(listed.length > 300, 'expected the whole suite, saw ' + listed.length);
    assert.equal(listed.every((full) => full.endsWith('.test.mjs')), true);
    assert.deepEqual([...listed].sort(), listed, 'the list is sorted');
});

