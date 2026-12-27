/**
 * This is the guidance an agent reads about what it may call, so two things matter more than
 * anything else here: a tool that is not published must never appear, and an empty mount must
 * produce no section at all rather than an empty table. Neither had an assertion -- the only
 * test touching this module checked that the section was non-empty and free of old headings.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToolingPolicy, publicToolName, BASH_TOOL } from '../../lib/policy.js';

const render = (published, extra = {}) => renderToolingPolicy({ published, mounted: undefined, levels: undefined, ...extra });

test('a tool that is not published is never advertised', () => {
    const text = render([publicToolName('glob')]);
    assert.match(text, /ops_glob/, 'the published tool is named');
    assert.doesNotMatch(text, /ops_read_files/, 'an unpublished file tool stays out');
    assert.doesNotMatch(text, /ops_bash/, 'and so does an unpublished bash tool');
});

test('nothing published renders nothing at all', () => {
    assert.equal(render([]), '', 'an empty mount gets no section, not an empty table');
});

test('the heading follows the strongest tool present', () => {
    assert.match(render([BASH_TOOL]), /^# Bash command execution: ops_bash/, 'bash leads');
    assert.match(render([publicToolName('glob')]), /^# Repository file tools/, 'file tools lead otherwise');
});

test('a missing shell component does not leave pwsh in the guidance', () => {
    const withShell = render([BASH_TOOL, 'pwsh']);
    assert.match(withShell, /pwsh \(host PowerShell\)/, 'published and mounted: the pwsh row is there');
    const withoutShell = render([BASH_TOOL, 'pwsh'], { shellComponent: false });
    assert.doesNotMatch(withoutShell, /pwsh \(host PowerShell\)/, 'absent component: the row is gone');
    assert.match(withoutShell, /No host pwsh tool is visible/, 'and the guidance says so instead of guessing');
});

test('extra guidance is carried through when it says something', () => {
    assert.match(render([BASH_TOOL], { extraGuidance: 'Prefer ops_bash for pipelines.' }), /Prefer ops_bash for pipelines\./);
    assert.equal(render([BASH_TOOL], { extraGuidance: '   ' }), render([BASH_TOOL]), 'blank guidance adds nothing');
});
