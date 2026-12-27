/**
 * The refusal is the product. `lib/download-guard/policy.js` decides whether a download is
 * refused and renders the replacement command the model is supposed to run instead — but
 * nothing tested it, and `detect.js` (the half that only recognises a download) was the only
 * covered half. The paths pinned here are the ones that change behaviour rather than wording:
 * every `allow` branch (an unconfigured install, a template that cannot name the URL), the
 * shell quoting of a URL that would otherwise split or inject, and the refusal's own claims
 * (which rule, which output, which command was blocked).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { decideDownload } from '../../lib/download-guard/policy.js';

const download = { rule: 'curl-output', url: 'https://example.com/a', target: 'out.bin' };
const command = 'curl -o out.bin https://example.com/a';
const forwarder = { template: 'myget {url} -o {file}' };

test('a call that is not a download is allowed and says nothing', () => {
    assert.deepEqual(decideDownload(undefined, forwarder, 'ls -la'), { kind: 'allow' });
});

test('an install that never configured a forwarder is not changed in any way', () => {
    assert.deepEqual(decideDownload(download, undefined, command), { kind: 'allow' });
    assert.deepEqual(decideDownload(download, { template: '' }, command), { kind: 'allow' });
    assert.deepEqual(decideDownload(download, { template: '   ' }, command), { kind: 'allow' });
});

test('a forwarder that cannot name what to fetch is not offered', () => {
    assert.deepEqual(decideDownload(download, { template: 'myget {file}' }, command), { kind: 'allow' });
    assert.deepEqual(decideDownload({ rule: 'curl-remote-name' }, { template: 'myget {url}' }, 'curl -O https://x/a'),
        { kind: 'allow' }, 'the detected call carried no URL');
});

test('a template that asks for the output name gets no guess when the call named none', () => {
    assert.deepEqual(decideDownload({ rule: 'wget', url: 'https://x/a' }, { template: 'myget {url} -o {file}' }, 'wget https://x/a'),
        { kind: 'allow' });
    assert.equal(decideDownload({ rule: 'wget', url: 'https://x/a' }, { template: 'myget {url}' }, 'wget https://x/a').kind,
        'deny', 'a template without {file} still refuses');
});

test('a configured forwarder refuses and names the rule, the output and the command', () => {
    const decision = decideDownload(download, forwarder, command);
    assert.equal(decision.kind, 'deny');
    assert.deepEqual(decision.info, { name: 'DownloadGuardError', code: 'DOWNLOAD_TO_FILE' });
    const lines = decision.reason.split('\n');
    assert.equal(lines[0], 'The configured download policy refuses this disk-writing curl-output call. No command was executed.');
    assert.equal(lines[1], 'Requested output: "out.bin".');
    assert.equal(lines[4], '  myget https://example.com/a -o out.bin');
    assert.equal(lines.at(-1), `Blocked command: ${command}`);
    assert.match(decision.reason, /URL: https:\/\/example\.com\/a$/mu);
    assert.match(decision.reason, /This alternative has not been executed or benchmarked\./u, 'the refusal must not claim it was tried');
});

test('a call that named no output says so instead of inventing one', () => {
    const decision = decideDownload({ rule: 'wget', url: 'https://x/a' }, { template: 'myget {url}' }, 'wget https://x/a');
    assert.equal(decision.reason.split('\n')[1], 'The original command chooses the output filename.');
    assert.doesNotMatch(decision.reason, /Requested output/u);
});

test('a URL that would split is quoted for a POSIX shell', () => {
    const decision = decideDownload({ rule: 'wget', url: "https://example.com/a b'c" }, { template: 'myget {url}' }, 'c');
    assert.equal(decision.reason.split('\n')[4], "  myget 'https://example.com/a b'\\''c'");
    const spaced = decideDownload({ rule: 'wget', url: 'https://example.com/a b.bin' }, { template: 'myget {url}' }, 'c');
    assert.equal(spaced.reason.split('\n')[4], "  myget 'https://example.com/a b.bin'",
        'a space alone splits the argument, so it is quoted even with no other punctuation');
    control: {
        const bare = decideDownload({ rule: 'wget', url: 'https://example.com:8080/a.bin' }, { template: 'myget {url}' }, 'c');
        assert.equal(bare.reason.split('\n')[4], '  myget https://example.com:8080/a.bin',
            'a URL the shell would not split stays bare — otherwise every refusal is harder to read');
        const punctuated = decideDownload({ rule: 'wget', url: 'https://x/a?x=1&y=2' }, { template: 'myget {url}' }, 'c');
        assert.equal(punctuated.reason.split('\n')[4], "  myget 'https://x/a?x=1&y=2'",
            'query punctuation the shell would split on is quoted, not left bare');
    }
});

test('the same URL is quoted in PowerShell syntax, where a quote doubles', () => {
    const decision = decideDownload({ rule: 'wget', url: "https://x/a'b" }, { template: 'iwr {url}', shell: 'pwsh' }, 'c');
    assert.equal(decision.reason.split('\n')[3], 'Use the configured downloader (pwsh syntax), after preserving required request options:');
    assert.equal(decision.reason.split('\n')[4], "  iwr 'https://x/a''b'");
});

test('an empty value becomes an empty argument rather than vanishing', () => {
    const decision = decideDownload({ rule: 'wget', url: '', target: undefined }, { template: 'myget {url}' }, 'c');
    assert.equal(decision.reason.split('\n')[4], "  myget ''");
});

test('a long blocked command is shortened, and a short one is not touched', () => {
    const long = `curl -o ${'a'.repeat(300)} https://x/a`;
    const shortened = decideDownload(download, { template: 'myget {url}' }, long).reason.split('\n').at(-1);
    assert.equal(shortened, `Blocked command: ${long.slice(0, 240)}...`);
    assert.equal(shortened.length, 'Blocked command: '.length + 243);
    const short = decideDownload(download, { template: 'myget {url}' }, command).reason.split('\n').at(-1);
    assert.doesNotMatch(short, /\.\.\.$/u, 'a command that fits is quoted whole');
});

test('the rendered command keeps unrelated placeholder text rather than dropping it', () => {
    const decision = decideDownload(download, { template: 'myget {url} {other}' }, command);
    assert.equal(decision.reason.split('\n')[4], '  myget https://example.com/a {other}');
});
