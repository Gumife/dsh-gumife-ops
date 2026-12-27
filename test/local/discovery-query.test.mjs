// Discovery is the only way an agent finds a tool it has not been handed, so refusing a
// query is a real outcome: the answer is undefined and the caller reports nothing found. It
// had no assertions at all -- every branch below was written and never watched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { requestedIndexQuery } from '../../lib/projections/ptc/discovery.js';

test('a shape this function does not speak is refused, not guessed at', () => {
    for (const args of [undefined, null, 'glob', 7, [], ['glob']])
        assert.equal(requestedIndexQuery(args), undefined, JSON.stringify(args));
    assert.equal(requestedIndexQuery({ query: 'glob', extra: 1 }), undefined, 'an unknown key is a refusal');
});

test('the query text is held to its own bounds', () => {
    assert.equal(requestedIndexQuery({ query: 7 }), undefined);
    assert.equal(requestedIndexQuery({ query: '' }), undefined);
    assert.equal(requestedIndexQuery({ query: ' padded' }), undefined, 'a padded query is a different query');
    assert.equal(requestedIndexQuery({ query: 'x'.repeat(257) }), undefined);
    assert.deepEqual(requestedIndexQuery({ query: 'x'.repeat(256) }), { query: 'x'.repeat(256), limit: 8 });
});

test('an id lookup folds to one exact hit, and only for an id the catalogue accepts', () => {
    assert.deepEqual(requestedIndexQuery({ query: 'id:files.read' }), { query: 'id:files.read', limit: 1 },
        'a bare id lookup asks for exactly one row instead of the default page');
    assert.equal(requestedIndexQuery({ query: 'id:Files.Read' }), undefined, 'the catalogue grammar is lowercase');
    assert.equal(requestedIndexQuery({ query: 'id:-leading' }), undefined, 'an id never starts with punctuation');
    assert.deepEqual(requestedIndexQuery({ query: 'id:files.read', limit: 4 }), { query: 'id:files.read', limit: 4 },
        'an explicit limit is honoured rather than overwritten by the fold');
});

test('the limit is an integer inside the range the caller may ask for', () => {
    assert.equal(requestedIndexQuery({ query: 'glob', limit: 0 }), undefined);
    assert.equal(requestedIndexQuery({ query: 'glob', limit: 17 }), undefined);
    assert.equal(requestedIndexQuery({ query: 'glob', limit: 2.5 }), undefined);
    assert.equal(requestedIndexQuery({ query: 'glob', limit: '4' }), undefined);
    assert.deepEqual(requestedIndexQuery({ query: 'glob', limit: 16 }), { query: 'glob', limit: 16 });
    assert.deepEqual(requestedIndexQuery({ query: 'glob' }), { query: 'glob', limit: 8 }, 'the default is eight');
});
