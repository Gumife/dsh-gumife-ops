// The snapshot is the only place that turns GitHub's answer into what the review packet shows,
// and it takes its runner as an argument. Everything here decides from a fake answer, so no
// network and no git: a wrong field, a missing SHA or an unanswered workflow is visible without
// waiting on a real pull request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewSnapshot } from '../../lib/review/snapshot.js';

const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);

/** A router rather than a script: each test names only the answers it cares about. */
function fakeRun(answers) {
    const calls = [];
    const run = async (command, args) => {
        calls.push(command + ' ' + args.join(' '));
        const key = args.join(' ');
        for (const [pattern, answer] of answers) {
            if (key.includes(pattern)) {
                if (typeof answer === 'function')
                    return answer(key);
                return { code: 0, stdout: JSON.stringify(answer), stderr: '' };
            }
        }
        return { code: 0, stdout: '{}', stderr: '' };
    };
    return { run, calls };
}

const pullRequest = (over = {}) => ({
    data: { repository: { pullRequest: {
        number: 7, title: 'A change', url: 'https://x/7', state: 'OPEN', isDraft: false,
        reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
        additions: 3, deletions: 1, changedFiles: 2, headRefOid: HEAD, baseRefOid: BASE, baseRefName: 'main',
        maintainerCanModify: true, author: { login: 'octocat' }, headRepository: { nameWithOwner: 'octocat/fork' },
        files: { nodes: [{ path: 'lib/a.js' }], pageInfo: { hasNextPage: false } },
        closingIssuesReferences: { nodes: [], pageInfo: { hasNextPage: false } },
        ...over,
    } } },
});

const runs = (list, extra = {}) => ({ workflow_runs: list, ...extra });
const aRun = (over = {}) => ({ id: 99, event: 'push', head_sha: BASE, status: 'completed', conclusion: 'success',
    name: 'CI', html_url: 'https://x/run/99', run_attempt: 1, created_at: '2026-01-01T00:00:00Z', pull_requests: [], ...over });

test('the input contract refuses what GitHub cannot answer', async () => {
    const { run } = fakeRun([]);
    const cases = [
        [{ repo: 'nope', prs: [1] }, /--repo must be owner\/name/],
        [{ repo: 'a/b', prs: [] }, /--prs must contain 1–5/],
        [{ repo: 'a/b', prs: [1, 2, 3, 4, 5, 6] }, /--prs must contain 1–5/],
        [{ repo: 'a/b', prs: [0] }, /--prs must contain 1–5/],
        [{ repo: 'a/b', prs: [1], base: 'has space' }, /--base must be a nonempty branch/],
        [{ repo: 'a/b', prs: [1], workflow: 'bad/name' }, /--workflow must be/],
    ];
    for (const [input, expected] of cases)
        await assert.rejects(() => reviewSnapshot(input, run), expected);
});

test('a repeated PR number is read once, not twice', async () => {
    const { run, calls } = fakeRun([['graphql', pullRequest()]]);
    const result = await reviewSnapshot({ repo: 'o/n', prs: [7, 7] }, run);
    assert.equal(result.prs.length, 1);
    assert.equal(calls.filter((call) => call.includes('graphql')).length, 1);
    assert.equal(calls.some((call) => call.startsWith('git')), false, 'no git without a checkout');
});

test('a base commit that cannot be verified is unknown, never assumed', async () => {
    const { run } = fakeRun([['commits/main', { sha: 'not-a-sha' }]]);
    const result = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
    assert.equal(result.base.ci.status, 'unknown');
    assert.match(result.base.ci.reason, /No verified head SHA/);
});

test('a workflow answer without an exact event and head is absence, not a pass', async () => {
    const { run } = fakeRun([
        ['commits/main', { sha: BASE }],
        ['actions/workflows', runs([aRun({ head_sha: 'c'.repeat(40) }), aRun({ event: 'pull_request' })])],
        ['graphql', pullRequest()],
    ]);
    const result = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
    assert.equal(result.base.ci.status, 'unknown');
    assert.match(result.base.ci.reason, /No eligible run among 2 returned candidates/);
});

test('a matching run is reported with its jobs, and a long job list is truncated', async () => {
    const jobs = Array.from({ length: 60 }, (_, index) => ({ name: 'job' + index, status: 'completed', conclusion: 'success' }));
    const { run } = fakeRun([
        ['commits/main', { sha: BASE }],
        ['actions/workflows', runs([aRun()])],
        ['/jobs', { total_count: 60, jobs }],
        ['graphql', pullRequest()],
    ]);
    const result = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
    assert.equal(result.base.ci.status, 'completed');
    assert.equal(result.base.ci.conclusion, 'success');
    assert.equal(result.base.ci.jobsTruncated, true);
    assert.equal(result.base.ci.jobs.length, 50);
    assert.equal(result.base.ci.jobs[0].name, 'job0');
});

test('file paths are classified, so a risky PR says why', async () => {
    const files = [{ path: 'package-lock.json' }, { path: '.github/workflows/ci.yml' }, { path: 'docs/contract.md' }, { path: 'CHANGELOG.md' }];
    const { run } = fakeRun([
        ['commits/main', { sha: BASE }],
        ['actions/workflows', runs([aRun()])],
        ['graphql', pullRequest({ files: { nodes: files, pageInfo: { hasNextPage: true } } })],
    ]);
    const result = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
    const pr = result.prs[0];
    assert.deepEqual(pr.risks, ['dependencies', 'workflows', 'schemas', 'changelog']);
    assert.equal(pr.filesTruncated, true);
    assert.equal(pr.headSha, HEAD);
});

test('a GraphQL error is an unknown PR, not an empty one', async () => {
    const { run } = fakeRun([
        ['commits/main', { sha: BASE }],
        ['actions/workflows', runs([aRun()])],
        ['graphql', { errors: [{ message: 'nope' }] }],
    ]);
    const result = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
    assert.equal(result.prs[0].status, 'unknown');
    assert.match(result.prs[0].reason, /GraphQL errors/);
});

test('a PR whose head SHA is missing is refused rather than half-reported', async () => {
    const { run } = fakeRun([
        ['commits/main', { sha: BASE }],
        ['actions/workflows', runs([aRun()])],
        ['graphql', pullRequest({ number: 7, headRefOid: undefined })],
    ]);
    const result = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
    assert.equal(result.prs[0].status, 'unknown');
    assert.match(result.prs[0].reason, /exact head SHA unavailable/);
});

test('claim evidence is graded, never asserted', async () => {
    const withAssignee = { nodes: [{ number: 1, url: 'u1', assignees: { nodes: [{ login: 'dev' }], pageInfo: { hasNextPage: false } }, comments: { nodes: [], pageInfo: { hasPreviousPage: false } } }], pageInfo: { hasNextPage: false } };
    const withComment = { nodes: [{ number: 2, url: 'u2', assignees: { nodes: [], pageInfo: { hasNextPage: true } }, comments: { nodes: [{ author: { login: 'x' }, body: 'I am taking this', url: 'c' }], pageInfo: { hasPreviousPage: false } } }], pageInfo: { hasNextPage: false } };
    const none = { nodes: [{ number: 3, url: 'u3', assignees: { nodes: [], pageInfo: { hasNextPage: false } }, comments: { nodes: [{ author: { login: 'y' }, body: 'unrelated chatter', url: 'c2' }], pageInfo: { hasPreviousPage: false } } }], pageInfo: { hasNextPage: false } };
    for (const [refs, expected] of [[withAssignee, 'assigned'], [withComment, 'possible_claim_comments'], [none, 'no_evidence_in_window']]) {
        const { run } = fakeRun([
            ['commits/main', { sha: BASE }],
            ['actions/workflows', runs([aRun()])],
            ['graphql', pullRequest({ closingIssuesReferences: refs })],
        ]);
        const result = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
        assert.equal(result.prs[0].issues[0].claimStatus, expected);
    }
});

test('the packet says partial for every reason that bounds the evidence, and completed only when none does', async () => {
    const answers = (prOver = {}, baseRunOver = {}, prRunOver = {}) => [
        ['commits/main', { sha: BASE }],
        ['workflows/ci.yml/runs?event=push', runs([aRun(baseRunOver)])],
        ['workflows/ci.yml/runs?event=pull_request', runs([aRun({ event: 'pull_request', head_sha: HEAD, ...prRunOver })])],
        ['graphql', pullRequest(prOver)],
    ];
    const status = async (prOver, baseRunOver, prRunOver) => {
        const { run } = fakeRun(answers(prOver, baseRunOver, prRunOver));
        return (await reviewSnapshot({ repo: 'o/n', prs: [7] }, run)).status;
    };
    assert.equal(await status(), 'completed', 'a verified base, a verified head and a clean merge assessment are enough');
    assert.equal(await status({}, { conclusion: 'success' }, { conclusion: 'failure' }), 'completed',
        'a red workflow is still a complete answer: the evidence exists and says failure');
    assert.equal(await status({}, { status: 'in_progress', conclusion: null }), 'completed',
        'a run still going is reported as it is; unknown is reserved for absence');
    const filePage = { nodes: [{ path: 'a.js' }], pageInfo: { hasNextPage: true } };
    assert.equal(await status({ files: filePage }), 'partial', 'a truncated file list bounds the risk scan');
    const issuesPage = { nodes: [], pageInfo: { hasNextPage: true } };
    assert.equal(await status({ closingIssuesReferences: issuesPage }), 'partial', 'a truncated issue list bounds the claim evidence');
    assert.equal(await status({ baseRefOid: 'c'.repeat(40) }), 'partial',
        'a PR built on a base this snapshot could not verify cannot be judged mergeable');
    assert.equal(await status({ mergeable: 'UNKNOWN' }), 'partial', 'an unanswered mergeability is not a clean merge');
    assert.equal(await status({ mergeable: 'CONFLICTING' }), 'completed', 'a stated conflict is an answer');
    const { run } = fakeRun([['commits/main', { sha: BASE }], ['workflows', runs([])], ['graphql', pullRequest()]]);
    const twoRuns = fakeRun([
        ['commits/main', { sha: BASE }],
        ['workflows/ci.yml/runs?event=pull_request', runs([
            aRun({ event: 'pull_request', head_sha: HEAD, id: 1, conclusion: 'failure', created_at: '2026-01-01T00:00:00Z' }),
            aRun({ event: 'pull_request', head_sha: HEAD, id: 2, conclusion: 'success', created_at: '2026-01-02T00:00:00Z' }),
        ])],
        ['graphql', pullRequest()],
    ]);
    const newest = (await reviewSnapshot({ repo: 'o/n', prs: [7] }, twoRuns.run)).prs[0];
    assert.equal(newest.ci.conclusion, 'success', 'the newest matching run answers for the head, not the first listed');
    assert.equal(newest.ci.url, 'https://x/run/99', 'and it is the run that was actually read');
    const unknownBase = await reviewSnapshot({ repo: 'o/n', prs: [7] }, run);
    assert.equal(unknownBase.status, 'partial', 'no base run at all is partial, not silent');
    assert.equal(unknownBase.base.ci.status, 'unknown');
});

test('mergeability keeps three states, and only a verified base may be matched', async () => {
    const cases = [['MERGEABLE', true], ['CONFLICTING', false], ['UNKNOWN', null]];
    for (const [reported, expected] of cases) {
        const { run } = fakeRun([
            ['commits/main', { sha: BASE }],
            ['workflows', runs([aRun({ event: 'pull_request', head_sha: HEAD })])],
            ['graphql', pullRequest({ mergeable: reported })],
        ]);
        const pr = (await reviewSnapshot({ repo: 'o/n', prs: [7] }, run)).prs[0];
        assert.equal(pr.githubMerge.mergeable, expected, reported);
        assert.equal(pr.githubMerge.matchesRequestedBase, true, 'the PR base is the verified base');
    }
    const { run } = fakeRun([
        ['commits/main', { sha: BASE }],
        ['workflows', runs([aRun({ event: 'pull_request', head_sha: HEAD })])],
        ['graphql', pullRequest({ baseRefOid: 'c'.repeat(40) })],
    ]);
    const pr = (await reviewSnapshot({ repo: 'o/n', prs: [7] }, run)).prs[0];
    assert.equal(pr.githubMerge.matchesRequestedBase, false, 'a different base is not the requested one');
    const unverified = fakeRun([
        ['commits/main', () => ({ code: 1, stdout: '', stderr: 'not found' })],
        ['workflows', runs([aRun({ event: 'pull_request', head_sha: HEAD })])],
        ['graphql', pullRequest()],
    ]);
    const unverifiedPr = (await reviewSnapshot({ repo: 'o/n', prs: [7] }, unverified.run)).prs[0];
    assert.equal(unverifiedPr.githubMerge.matchesRequestedBase, false,
        'with no verified base there is nothing to match, even when the SHAs would be equal');
    const bothMissing = fakeRun([
        ['commits/main', () => ({ code: 1, stdout: '', stderr: 'not found' })],
        ['workflows', runs([aRun({ event: 'pull_request', head_sha: HEAD })])],
        ['graphql', pullRequest({ baseRefOid: '' })],
    ]);
    const emptyPr = (await reviewSnapshot({ repo: 'o/n', prs: [7] }, bothMissing.run)).prs[0];
    assert.equal(emptyPr.githubMerge.matchesRequestedBase, false,
        'two empty strings are not a match: an unknown base must not report itself as the requested one');
});

test('an answer for another PR, or without a usable head SHA, is unknown rather than reused', async () => {
    for (const over of [{ number: 8 }, { headRefOid: 'not-a-sha' }, { headRefOid: '' }]) {
        const { run } = fakeRun([
            ['commits/main', { sha: BASE }],
            ['workflows', runs([aRun()])],
            ['graphql', pullRequest(over)],
        ]);
        const pr = (await reviewSnapshot({ repo: 'o/n', prs: [7] }, run)).prs[0];
        assert.equal(pr.status, 'unknown', JSON.stringify(over));
        assert.equal(pr.headSha, undefined, 'nothing is reported under a SHA the snapshot could not verify');
    }
});

test('a packet over 64 KiB is bounded and marked, never silently shipped whole', async () => {
    const { renderSnapshot } = await import('../../lib/review/snapshot.js');
    const huge = { version: 1, status: 'completed', prs: [{ number: 7, headSha: HEAD, url: 'u', title: 'x'.repeat(70_000) }] };
    const rendered = renderSnapshot(huge);
    assert.ok(Buffer.byteLength(rendered) < 64 * 1024, 'the bounded packet fits the cap');
    const parsed = JSON.parse(rendered);
    assert.equal(parsed.status, 'partial');
    assert.equal(parsed.outputTruncated, true);
    assert.equal(parsed.prs[0].number, 7);
    assert.equal(parsed.prs[0].headSha, HEAD);
    assert.match(parsed.prs[0].omitted, /exceeded 64 KiB/u);
    assert.equal(parsed.prs[0].title, undefined, 'the omitted field is what made it too big');
    assert.equal(renderSnapshot({ prs: [] }), '{"prs":[]}', 'a packet under the cap is passed through unchanged');
});
