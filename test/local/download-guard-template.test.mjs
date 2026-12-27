/**
 * The download forwarder's configuration is the part an operator gets wrong once and then
 * never again: a template that cannot name the URL, a placeholder glued to a flag, a quote
 * that never closes. Each of those has its own message in `lib/config.js`, and until now
 * nothing asserted any of them — the only test touching `downloadGuard` checked that the
 * docs examples use keys the resolver accepts.
 *
 * The quote scanner has two rejection paths that look alike and are reached differently:
 * a balanced quoted placeholder fails the token rule, while an unbalanced quote with a
 * standalone placeholder inside it fails the character rule. Both are pinned here, because
 * collapsing them into one message would lose the reason the operator needs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig } from '../../lib/config.js';

function guard(raw) {
    return resolveConfig({ downloadGuard: raw }).downloadGuard;
}

function rejection(raw) {
    try {
        guard(raw);
    }
    catch (error) {
        return error.message;
    }
    assert.fail(`expected a rejection for ${JSON.stringify(raw)}`);
}

test('an absent or empty forwarder resolves to the inert state', () => {
    assert.deepEqual(guard(undefined), { template: '' });
    assert.deepEqual(guard(null), { template: '' });
    assert.deepEqual(guard({}), { template: '' });
    assert.deepEqual(guard({ template: '' }), { template: '' });
    assert.deepEqual(guard({ template: '   ' }), { template: '' }, 'whitespace is not a command');
});

test('the template is trimmed and the shell is carried only when configured', () => {
    assert.deepEqual(guard({ template: '  myget {url}  ' }), { template: 'myget {url}' });
    assert.deepEqual(guard({ template: 'myget {url}', shell: 'bash' }), { template: 'myget {url}', shell: 'bash' });
    assert.deepEqual(guard({ template: 'iwr {url}', shell: 'pwsh' }), { template: 'iwr {url}', shell: 'pwsh' });
    assert.equal('shell' in guard({ template: 'myget {url}' }), false, 'an unconfigured shell must stay absent');
});

test('a value of the wrong type is refused by type and size, never by content', () => {
    assert.match(rejection({ template: 5 }), /downloadGuard\.template must be a string, got a number/u);
    assert.match(rejection({ template: ['myget {url}'] }), /got an array of 1 item/u);
    assert.match(rejection([]), /downloadGuard must be an object, got an array of 0 items/u);
    assert.match(rejection('myget {url}'), /downloadGuard must be an object, got a string of 11 characters/u);
});

test('an unknown key inside the block is refused rather than ignored', () => {
    assert.match(rejection({ template: 'myget {url}', sheel: 'bash' }), /unknown key\(s\) "sheel"/u);
});

test('a template that cannot name the URL is refused', () => {
    assert.match(rejection({ template: 'myget' }), /must contain \{url\} so the suggested command can identify what to fetch/u);
    assert.match(rejection({ template: 'myget {file}' }), /must contain \{url\}/u);
    assert.equal(guard({ template: 'myget -o {file} {url}' }).template, 'myget -o {file} {url}',
        '{file} is optional, so a template that names both is accepted');
});

test('a placeholder glued to other text is refused as not standalone', () => {
    for (const template of ['myget --url={url}', 'myget {url}x', 'myget "{url}"', "myget '{url}'", 'myget "x {url} y"']) {
        assert.match(rejection({ template }), /placeholders must be standalone unquoted arguments/u, template);
    }
    assert.match(rejection({ template: 'myget {url} --out="{file}"' }), /standalone unquoted arguments/u);
});

test('a standalone placeholder inside an unclosed quote is refused as quoted', () => {
    for (const template of ['myget "abc {url} def', "myget 'abc {url} def", 'myget {url} "x {file} y']) {
        assert.match(rejection({ template }), /placeholders must be unquoted/u, template);
    }
});

test('an unbalanced quote is refused even when the placeholder itself is fine', () => {
    for (const template of ['myget {url} "abc', "myget {url} 'abc", 'myget {url}"', 'myget {url} "a" "b']) {
        assert.match(rejection({ template }), /must use balanced quotes/u, template);
    }
});

test('a backslash escapes only inside double quotes, and only there', () => {
    assert.equal(guard({ template: 'myget {url} "a \\" b"' }).template, 'myget {url} "a \\" b"',
        'the escaped quote does not close the run');
    assert.equal(guard({ template: "myget 'a\\' {url}" }).template, "myget 'a\\' {url}",
        'a backslash inside single quotes is literal, so the quote after it closes the run');
    assert.match(rejection({ template: 'myget {url} "a \\"' }), /must use balanced quotes/u, 'a trailing escape leaves the run open');
});

test('an unconfigured shell cannot be spelled as some other shell', () => {
    assert.match(rejection({ template: 'myget {url}', shell: 'zsh' }), /downloadGuard\.shell must be bash or pwsh/u);
    assert.match(rejection({ template: 'myget {url}', shell: '' }), /must be bash or pwsh/u);
    assert.match(rejection({ template: 'myget {url}', shell: null }), /must be bash or pwsh/u, 'null is not "unset" for the shell');
});

test('other placeholders are left alone, because the guard only fills url and file', () => {
    assert.equal(guard({ template: 'myget {url} {other}' }).template, 'myget {url} {other}');
    assert.equal(guard({ template: 'myget {url} $HOME' }).template, 'myget {url} $HOME');
});
