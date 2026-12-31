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

// A substitution belongs to one sub-command. Leaving out the whole line instead meant any `$`
// -- a variable, `$?` -- switched the detector off for a download elsewhere on the line.
test('one substitution does not switch the detector off for the rest of the line', () => {
    assert.equal(inspectCommand('echo $HOME'), undefined, 'a lone variable is not a download');
    assert.ok(inspectCommand('echo $HOME; curl -o a.bin https://x/a'),
        'the download in the next sub-command is still seen');
    assert.ok(inspectCommand('echo $(date) && wget -O b.bin https://x/b'),
        'a substitution before && does not hide a download after it');
    assert.equal(inspectCommand('x=$(cat f)'), undefined, 'the substitution itself is not inspected');
});

// Blanking the substitution body rather than the whole segment matters for the download that
// carries one in its own argument: `$(date)` in a filename used to make the segment disappear.
test('a substitution inside the download argument does not hide the download', () => {
    assert.ok(inspectCommand('curl -o p.exe https://x/a-$(date).exe'), 'a dated filename is still a download');
    assert.ok(inspectCommand('wget -O r.bin https://x/r?t=$(date +%s)'), 'a cache-busting query is still a download');
});

test('a here-document still leaves the line alone, because its body is on the next lines', () => {
    assert.equal(inspectCommand('cat <<EOF\ncurl -o a https://x/a\nEOF'), undefined);
});
