/**
 * Which proxy a download uses, and whether it uses one at all. Exported so the precedence can be
 * asserted: passing --proxy explicitly is what makes the answer independent of curl's own
 * variable precedence, so the order here IS the documented answer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyFor } from '../../lib/cli/provision-shells.js';

test('the proxy precedence puts HTTPS above HTTP, and upper case above lower', () => {
    assert.equal(proxyFor({ HTTPS_PROXY: 'https://a', HTTP_PROXY: 'http://b' }), 'https://a');
    assert.equal(proxyFor({ HTTP_PROXY: 'http://b' }), 'http://b');
    assert.equal(proxyFor({ https_proxy: 'https://lower' }), 'https://lower');
    assert.equal(proxyFor({ https_proxy: 'https://lower', HTTP_PROXY: 'http://upper' }), 'https://lower',
        'a lower-case HTTPS entry still outranks an upper-case HTTP one');
});

test('a blank or whitespace variable is not a proxy', () => {
    assert.equal(proxyFor({ HTTPS_PROXY: '' }), undefined, 'empty is absent, not an empty --proxy value');
    assert.equal(proxyFor({ HTTPS_PROXY: '   ' }), undefined);
    assert.equal(proxyFor({}), undefined);
    assert.equal(proxyFor({ HTTPS_PROXY: ' https://a ' }), 'https://a', 'and a real value is trimmed');
});
