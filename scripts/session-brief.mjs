/**
 * One command that answers "where is this repository right now" without reading history.
 *
 * It exists because a long session loses detail: the same slips came back three times in one
 * afternoon (a ledger row without the audit-doc name, a hand-written line count, a commit made
 * after running only part of the gates). None of those are knowledge problems -- they are things
 * that must be read off the tree instead of remembered. Everything here is measured now.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Overridable so the two fragile readings below (stamp age, the sibling acceptance script) can be
// exercised against a temporary tree instead of only against this checkout.
const ROOT = process.env.DSH_OPS_BRIEF_ROOT ?? join(fileURLToPath(import.meta.url), '..', '..');
const WORKSPACE = process.env.DSH_OPS_BRIEF_WORKSPACE ?? join(ROOT, '..');
const read = (rel) => { try { return readFileSync(join(ROOT, rel), 'utf8'); } catch { return ''; } };
const git = (args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };

const lines = [];
const say = (label, value) => lines.push(String(label).padEnd(22) + String(value));

say('head', git(['log', '-1', '--format=%h %s']) || '(no commits)');
say('branch', (git(['status', '--porcelain=v1', '-b']).split(String.fromCharCode(10))[0] || '').trim());
const dirty = git(['status', '--porcelain']).split(String.fromCharCode(10)).filter(Boolean).length;
say('uncommitted', dirty === 0 ? 'none' : dirty + ' path(s)');
say('tags', (git(['tag', '--points-at', 'HEAD']) || '(none on HEAD)'));

const gates = ['check', 'check-js-ranges', 'check-rust', 'check-aux'];
const failed = [];
for (const gate of gates) {
    try { execFileSync(process.execPath, [join(ROOT, 'ops-coverage', gate + '.mjs')], { cwd: ROOT, stdio: 'ignore' }); }
    catch { failed.push(gate); }
}
say('ledger gates', failed.length === 0 ? gates.length + ' of ' + gates.length + ' pass' : 'FAILED: ' + failed.join(', '));

// Both quote styles: an entry written with double quotes was invisible to this counter, and it
// reported a smaller number without any way to notice. `state-numbers` now cross-checks the count
// against the module itself.
const mutations = (read('scripts/mutate-gates.mjs').match(/^\s{8}id: ['"]/gm) || []).length;
const suites = existsSync(join(ROOT, 'test', 'local')) ? readdirSync(join(ROOT, 'test', 'local')).filter((n) => n.endsWith('.test.mjs')).length : 0;
say('mutations / suites', mutations + ' mutations, ' + suites + ' test files');

// verify.ps1 lives beside the checkout, not inside it, so a fresh clone has the ledger gates and
// nothing else. Saying which of the two gates exist stops "4 of 4 pass" from reading as the
// whole acceptance story.
const workspaceGate = ['verify.ps1', 'verify.sh'].find((name) => existsSync(join(WORKSPACE, name)));
say('workspace gate', workspaceGate === undefined
    ? 'absent -- this clone has the repository gates only'
    : workspaceGate + ' beside the checkout (live acceptance runnable)');

// The suite reuses a stamp when the tree is unchanged, so "the gate passed" can mean "nothing
// ran". On 2026-12-27 that read as a verified 0.4 run and was not one, so the age is printed.
const stamp = read('native/target/verify-suite.stamp.json');
if (stamp === '') say('suite stamp', 'none -- the suite has not run in this checkout');
else {
    const at = (/"at": "([^"]+)"/.exec(stamp) || [])[1] || '';
    const key = (/"key": "([^"]+)"/.exec(stamp) || [])[1] || '';
    const since = at === '' ? '' : git(['rev-list', '--count', '--since=' + at, 'HEAD']);
    say('suite stamp', key.slice(0, 8) + ' written ' + at + (since === '' ? '' : ' (' + since + ' commit(s) since)'));
}

// A commit hash goes stale the moment it is committed; a timestamp ages honestly, so the note
// says when it was written and this counts the commits since. Past a handful, re-read the note
// instead of trusting it.
const state = read('docs/STATE.md');
// "Have I already done this?" is a lookup, not a memory: the closed list is counted here.
const closedSection = state.split('## 已关闭')[1];
const closedCount = closedSection === undefined ? 0 : (closedSection.split('## ')[0].match(/^- /gm) || []).length;
say('closed items', closedCount === 0 ? 'none recorded' : closedCount + ' recorded (docs/STATE.md)');
const declared = (state.match(/^As of: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/m) || [])[1];
if (!state) say('STATE.md', 'MISSING -- docs/STATE.md is the resume card');
else if (!declared) say('STATE.md', 'no "As of: YYYY-MM-DDTHH:MM" line -- drift cannot be detected');
else {
    let since = '?';
    try { since = execFileSync('git', ['rev-list', '--count', '--since=' + declared, 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { }
    say('STATE.md', since + ' commit(s) since ' + declared + (Number(since) > 3 ? ' -- re-read it' : ''));
}

// The next block is guidance for a human, and printing all of it turns a push log into a wall.
// The count is the signal; three bullets are enough to see what kind of work is queued.
const afterNext = state.split('## Next')[1];
const nextBlock = afterNext === undefined ? '' : afterNext.split('## ')[0];
const nextItems = (nextBlock.match(/^- /gm) || []).length;
say('next items', nextItems === 0 ? 'none in docs/STATE.md' : nextItems + ' in docs/STATE.md (first 3 printed)');

console.log(lines.join(String.fromCharCode(10)));
const queued = nextBlock.split(String.fromCharCode(10)).filter((line) => line.startsWith('- ')).slice(0, 3);
if (queued.length > 0) {
    console.log('');
    console.log('next, from docs/STATE.md (first ' + queued.length + ' of ' + nextItems + '):');
    for (const line of queued) console.log(line);
}
