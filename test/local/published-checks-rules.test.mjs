// The three verdicts of `verify-published.mjs`, tested through fabricated inputs. The script
// itself needs the network and a real release, so its own run cannot be made to fail on purpose;
// two of these can be wrong without printing an error.
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { archiveRoot, doctorVerdict, parseOrigin, repositoryOf } from '../../scripts/published-checks.mjs';

// The remote in this checkout is spelled this way, and `gh` cannot infer a repository from it.
test('an ssh remote with a port parses to owner and repo', () => {
    assert.deepEqual(parseOrigin('ssh://git@ssh.github.com:443/Gumife/dsh-gumife-ops.git'), { owner: 'Gumife', repo: 'dsh-gumife-ops' });
});

test('https and scp-style remotes parse too, with or without the .git suffix', () => {
    assert.deepEqual(parseOrigin('https://github.com/acme/tool'), { owner: 'acme', repo: 'tool' });
    assert.deepEqual(parseOrigin('https://github.com/acme/tool.git'), { owner: 'acme', repo: 'tool' });
    assert.deepEqual(parseOrigin('git@github.com:acme/tool.git'), { owner: 'acme', repo: 'tool' });
});

test('something that is not an owner/repo remote parses to nothing', () => {
    assert.equal(parseOrigin('nonsense'), null);
    assert.equal(parseOrigin(''), null);
    assert.equal(parseOrigin(null), null);
});

test('the repository string is what gh --repo takes', () => {
    assert.equal(repositoryOf('ssh://git@ssh.github.com:443/Gumife/dsh-gumife-ops.git'), 'Gumife/dsh-gumife-ops');
    assert.equal(repositoryOf('/single-segment'), null, 'no second segment, so no owner/repo');
});

test('a prefixed archive root is chosen when the manifest is inside it', () => {
    const exists = (candidate) => candidate === join('/unzip', 'dsh-ops', 'package.json');
    assert.equal(archiveRoot('/unzip', 'dsh-ops', exists), join('/unzip', 'dsh-ops'));
});

test('a flat archive keeps the unpack directory as its root', () => {
    assert.equal(archiveRoot('/unzip', 'dsh-ops', () => false), '/unzip');
});

test('a zero exit whose summary says no failures is a pass', () => {
    assert.deepEqual(doctorVerdict(0, 'line\nsummary: 12 ok, 0 fail\n'), { ok: true, summary: 'summary: 12 ok, 0 fail' });
});

// Both halves are required: a cheerful summary cannot rescue a non-zero exit, and a zero exit
// with failures in the report is exactly the shape this check exists to catch.
test('a zero exit with failures in the summary is not a pass', () => {
    assert.equal(doctorVerdict(0, 'summary: 11 ok, 1 fail').ok, false);
});

test('a non-zero exit is not a pass however cheerful the summary', () => {
    assert.equal(doctorVerdict(1, 'summary: 12 ok, 0 fail').ok, false);
});

test('a report with no summary line is not a pass and names nothing', () => {
    const verdict = doctorVerdict(0, 'just chatter');
    assert.deepEqual(verdict, { ok: false, summary: '' });
});
