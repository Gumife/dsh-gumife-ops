/** Two spellings that used to switch the download guard off entirely. */
import { strict as assert } from 'node:assert';
import test from 'node:test';

import { inspectCommand } from '../../lib/download-guard/detect.js';

test('a trailing comment does not switch the detector off', () => {
    assert.ok(inspectCommand('curl -o out.zip https://x/a.zip'), 'the plain form is a hit');
    assert.ok(inspectCommand('curl -o out.zip https://x/a.zip #fetch'),
        'the same command with a trailing comment is still a download');
});

test('the value-taking flag at the end of a cluster is read', () => {
    assert.ok(inspectCommand('curl -fsSLo out.sh https://x/a.sh'),
        '-fsSLo takes the next argument, which is the ordinary spelling');
    assert.ok(inspectCommand('curl -o out.zip https://x/a#frag'),
        'a URL fragment is not a comment');
});

test('a read-only request is still allowed', () => {
    assert.equal(inspectCommand('curl -I https://x/a'), undefined);
});
