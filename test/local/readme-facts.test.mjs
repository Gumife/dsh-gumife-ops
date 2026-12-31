/**
 * Two numbers in the READMEs are copies of values that live in `package.json`: the local version and
 * the DSH range the host enforces. Both had drifted -- `.7` against `.18`, and `<0.4.0-0` against
 * `<0.5.0-0` -- and nothing noticed, because a number written into prose cannot fail. This can.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const READMES = ['README.md', 'README.en.md'];

test('the DSH range the READMEs state is the one the host enforces', () => {
    const wrong = [];
    for (const rel of READMES) {
        if (!readFileSync(join(root, rel), 'utf8').includes('`' + pkg.engines.dsh + '`'))
            wrong.push(rel + ' does not state ' + pkg.engines.dsh);
    }
    assert.deepEqual(wrong, [], wrong.join('; '));
});

test('the local version the READMEs state is the version in package.json', () => {
    const wrong = [];
    for (const rel of READMES) {
        if (!readFileSync(join(root, rel), 'utf8').includes(pkg.version))
            wrong.push(rel + ' does not state ' + pkg.version);
    }
    assert.deepEqual(wrong, [], wrong.join('; '));
});
