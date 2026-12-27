/**
 * The module's own docstring sets the standard: every rule needs a WRITE signal, because a
 * false negative leaves the command behaving as it always did while a false positive refuses a
 * working command. Nothing tested that, so both directions are pinned here: the five download
 * shapes that must be caught, and the shapes that mention a downloader but land nothing on disk.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCommand } from '../../lib/download-guard/detect.js';

test('a download that names a file is reported with its rule and target', () => {
    assert.deepEqual(inspectCommand('curl -o out.bin https://example.com/a'),
        { rule: 'curl-output', url: 'https://example.com/a', target: 'out.bin' });
    assert.deepEqual(inspectCommand('wget -O out.bin https://example.com/a'),
        { rule: 'wget', url: 'https://example.com/a', target: 'out.bin' });
    assert.deepEqual(inspectCommand('Invoke-WebRequest -Uri https://x/a -OutFile a.bin'),
        { rule: 'Invoke-WebRequest', url: 'https://x/a', target: 'a.bin' });
});

test('a download buried after another sub-command is still examined on its own', () => {
    assert.equal(inspectCommand('cd /tmp && curl -o a.bin https://x/a').target, 'a.bin');
    assert.equal(inspectCommand('echo done\nwget -O b.bin https://x/b').target, 'b.bin', 'a newline separates too');
});

test('mentioning a downloader without a write signal is not a download', () => {
    assert.equal(inspectCommand('curl https://example.com/a'), undefined, 'bare curl prints to stdout');
    assert.equal(inspectCommand('Invoke-RestMethod -Uri https://x/a'), undefined, 'parsed object, not a file');
    assert.equal(inspectCommand('node download.cjs --help'), undefined, 'the documented false-positive trap');
    assert.equal(inspectCommand('echo "a; curl -o z https://x/z"'), undefined, 'quoted text is not a command');
});

test('the documented stdout spellings stay allowed', () => {
    assert.equal(inspectCommand('curl -o - https://x/a'), undefined, 'a dash means stdout');
    assert.equal(inspectCommand('wget -qO- https://x/a'), undefined, 'the documented way to pipe wget');
    assert.equal(inspectCommand('curl --spider https://x/a'), undefined, 'spider only checks existence');
    assert.equal(inspectCommand('curl --help'), undefined, 'help is not a download');
});
