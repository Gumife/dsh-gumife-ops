/**
 * Does each version the GitHub releases announce exist on the npm registry?
 *
 * `npm publish` returns success once the registry accepts the upload. This account has staged
 * publishing on, so the version stays private until a maintainer approves it with 2FA; a green
 * publish workflow proves acceptance, not public availability. The 2026-12-31 run 52935909318
 * printed success for 0.6.0-local.20 at 09:03:43Z, and the registry's time field shows the
 * version appeared at 09:07:52Z.
 *
 * This script is the check the scheduled npm-landing workflow runs. It compares non-draft releases
 * from the last WINDOW_DAYS with the registry's version list, opens an issue when a version is
 * still missing after GRACE_HOURS, and closes that issue once the version appears. Closing an
 * issue by hand marks a version as never going to npm and silences the alert for it. Run it with
 * --dry-run to print without writing. The pure functions are exported so tests drive every branch
 * without the network.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { repositoryOf } from './published-checks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WINDOW_DAYS = 30;
export const GRACE_HOURS = 12;
export const ISSUE_PREFIX = 'npm landing: ';

/** Non-draft releases from the window, newest first, as { tag, version, publishedAt }. */
export function releasedVersions(releases, now, windowDays = WINDOW_DAYS) {
    const cutoff = now.getTime() - windowDays * 24 * 60 * 60 * 1000;
    return (releases ?? [])
        .filter((r) => r && !r.draft && typeof r.tag_name === 'string' && r.tag_name.startsWith('v'))
        .map((r) => ({ tag: r.tag_name, version: r.tag_name.slice(1), publishedAt: new Date(r.published_at ?? r.created_at ?? 0) }))
        .filter((r) => !Number.isNaN(r.publishedAt.getTime()) && r.publishedAt.getTime() >= cutoff)
        .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
}

/** 'landed' when the registry lists the version, 'overdue' once the grace period is over. */
export function landingVerdict(release, versions, now, graceHours = GRACE_HOURS) {
    if (versions.includes(release.version)) return 'landed';
    const ageHours = (now.getTime() - release.publishedAt.getTime()) / (60 * 60 * 1000);
    return ageHours >= graceHours ? 'overdue' : 'grace';
}

export function issueTitle(version) {
    return ISSUE_PREFIX + 'v' + version + ' is not on npm yet';
}

export function issueBody(release, packageName, repo) {
    return [
        'The release [' + release.tag + '](https://github.com/' + repo + '/releases/tag/' + release.tag + ') was published at ' + release.publishedAt.toISOString() + ', but the npm registry does not list `' + packageName + '@' + release.version + '` yet.',
        '',
        'If this account has staged publishing on, `npm publish` only stages the version and a maintainer has to approve it with 2FA:',
        '',
        '- on npmjs.com, open the package and its Staged Packages tab, then approve the version;',
        '- or run `npm stage list ' + packageName + '`, then `npm stage approve <stage-id>`.',
        '',
        'Check with `npm view ' + packageName + '@' + release.version + ' version --registry=https://registry.npmjs.org`.',
        '',
        'The scheduled npm-landing workflow closes this issue once the version is listed.',
    ].join('\n');
}

async function call(url, token, options = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-gumife-ops-npm-landing' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, { method: options.method ?? 'GET', headers, body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error((options.method ?? 'GET') + ' ' + url + ' -> HTTP ' + res.status + ': ' + (await res.text()).slice(0, 200));
    const text = await res.text();
    return text === '' ? null : JSON.parse(text);
}

async function main() {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    let repo = process.env.GITHUB_REPOSITORY ?? '';
    if (repo === '') {
        const origin = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
        repo = repositoryOf(origin) ?? '';
    }
    if (repo === '') { console.error('check-npm-landing: no GITHUB_REPOSITORY and the origin remote is not owner/repo'); process.exit(2); }
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
    const dryRun = process.argv.includes('--dry-run');
    const now = new Date();
    const api = 'https://api.github.com/repos/' + repo;

    const releases = await call(api + '/releases?per_page=100', token);
    const listed = releasedVersions(releases, now);
    const registry = await call('https://registry.npmjs.org/' + encodeURIComponent(pkg.name), '');
    const versions = Object.keys(registry.versions ?? {});

    const issues = (await call(api + '/issues?state=all&per_page=100', token)).filter((i) => !i.pull_request);
    const byTitle = new Map(issues.map((i) => [i.title, i]));

    let overdue = 0;
    for (const release of listed) {
        const verdict = landingVerdict(release, versions, now);
        const title = issueTitle(release.version);
        const existing = byTitle.get(title);
        if (verdict === 'landed') {
            console.log('  ok       ' + release.tag + ' is listed on npm');
            if (existing && existing.state === 'open') {
                if (dryRun) console.log('           would close issue #' + existing.number);
                else {
                    await call(api + '/issues/' + existing.number + '/comments', token, { method: 'POST', body: { body: release.tag + ' is now listed on the npm registry: https://www.npmjs.com/package/' + pkg.name } });
                    await call(api + '/issues/' + existing.number, token, { method: 'PATCH', body: { state: 'closed' } });
                    console.log('           closed issue #' + existing.number);
                }
            }
            continue;
        }
        if (verdict === 'grace') {
            console.log('  wait     ' + release.tag + ' is not listed yet (within the ' + GRACE_HOURS + 'h grace period)');
            continue;
        }
        if (existing && existing.state === 'closed') {
            console.log('  ack      ' + release.tag + ' is not listed; issue #' + existing.number + ' was closed, leaving it alone');
            continue;
        }
        overdue += 1;
        console.log('  overdue  ' + release.tag + ' is not listed on npm');
        if (existing) {
            console.log('           issue #' + existing.number + ' is already open');
        } else if (dryRun) {
            console.log('           would open an issue: ' + title);
        } else {
            const created = await call(api + '/issues', token, { method: 'POST', body: { title, body: issueBody(release, pkg.name, repo) } });
            console.log('           opened issue #' + created.number);
        }
    }
    if (overdue > 0) {
        console.error('check-npm-landing: ' + overdue + ' release(s) are not on npm; approve the staged publish, or close the issue to mark one as never published');
        process.exit(1);
    }
    console.log('check-npm-landing: every release in the window is on npm');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((error) => { console.error('check-npm-landing: ' + (error?.stack ?? String(error))); process.exit(1); });
}