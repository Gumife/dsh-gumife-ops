/**
 * The npm landing check decides whether the newest release is on the registry and when a missing
 * one is due an alert. These tests pin the pure decisions; the network side is the workflow.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GRACE_HOURS, issueBody, issueTitle, landingVerdict, latestRelease } from '../../scripts/check-npm-landing.mjs';

const NOW = new Date('2027-01-01T00:00:00Z');
const release = (version, hoursAgo) => ({
    tag: 'v' + version,
    version,
    publishedAt: new Date(NOW.getTime() - hoursAgo * 3600 * 1000),
});

test('latestRelease picks the newest non-draft v-tag and ignores drafts and other tags', () => {
    const releases = [
        { tag_name: 'v0.6.0-local.20', draft: false, published_at: '2026-12-31T09:00:00Z' },
        { tag_name: 'v0.6.0-local.19', draft: false, published_at: '2026-12-31T08:00:00Z' },
        { tag_name: 'v0.6.0-local.21', draft: true, published_at: '2026-12-31T10:00:00Z' },
        { tag_name: 'nightly', draft: false, published_at: '2026-12-31T11:00:00Z' },
    ];
    assert.equal(latestRelease(releases)?.version, '0.6.0-local.20');
});

test('latestRelease returns null when there is no released v-tag', () => {
    assert.equal(latestRelease([{ tag_name: 'v1.0.0', draft: true, published_at: '2026-12-31T09:00:00Z' }]), null);
});

test('landingVerdict says landed when the registry lists the version', () => {
    assert.equal(landingVerdict(release('1.0.0', 100), ['1.0.0'], NOW), 'landed');
});

test('landingVerdict keeps a missing version in grace before the boundary and overdue at it', () => {
    assert.equal(landingVerdict(release('1.0.0', GRACE_HOURS - 0.5), [], NOW), 'grace');
    assert.equal(landingVerdict(release('1.0.0', GRACE_HOURS), [], NOW), 'overdue');
});

test('issueTitle names the version so an existing issue is found again', () => {
    assert.match(issueTitle('0.6.0-local.20'), /0\.6\.0-local\.20/);
});

test('issueBody carries the release, both approval routes and the verification command', () => {
    const body = issueBody(release('0.6.0-local.20', 13), 'dsh-gumife-ops', 'Gumife/dsh-gumife-ops');
    assert.match(body, /releases\/tag\/v0\.6\.0-local\.20/);
    assert.match(body, /Staged Packages/);
    assert.match(body, /npm stage approve/);
    assert.match(body, /npm view dsh-gumife-ops@0\.6\.0-local\.20 version/);
});