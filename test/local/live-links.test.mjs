/**
 * The live plugins AGENTS.md calls running code, judged from a directory tree instead of from this
 * machine. verify.ps1 carried this decision outside the repository, where it could only ever be
 * green: nobody could construct a profile that made it fail. These cases are that construction.
 *
 * Three outcomes exist on purpose. "Not installed" is skipped -- the source stays in the workspace
 * after a plugin is unmounted, and calling that a failure would make the gate red forever. "Declared
 * but not installed", "copied instead of linked" and "pointing elsewhere" fail, because each of them
 * breaks a plugin AGENTS.md claims is running.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LIVE_PLUGINS, linkVerdict, liveLinkReport, normalizePath, readDependencies } from '../../scripts/check-live-links.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
/** A junction needs no privilege on Windows; on posix the same call takes 'dir'. */
const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';
const PLUGIN = { name: 'dsh-memory', source: 'dsh-memory' };

function tree(t, { deps = {}, link = null, source = true, sourcePackage = true, profileJson = null } = {}) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-live-links-'));
    // A fixture that outlives a failure is the only way to inspect a reparse point afterwards.
    // These same junctions have been reported as "not a link" on a loaded suite and as links when
    // run alone (2026-12-28, cause unknown); set DSH_OPS_KEEP_FIXTURES=1 and the directory stays.
    const keep = process.env.DSH_OPS_KEEP_FIXTURES === '1';
    t.after(() => {
        if (keep === true) {
            t.diagnostic('kept fixture: ' + base);
            return;
        }
        fs.rmSync(base, { recursive: true, force: true });
    });
    const workspace = path.join(base, 'ws');
    const profile = path.join(base, 'profile');
    const sourceDir = path.join(workspace, PLUGIN.source);
    fs.mkdirSync(path.join(profile, 'node_modules'), { recursive: true });
    if (source) {
        fs.mkdirSync(sourceDir, { recursive: true });
        if (sourcePackage) fs.writeFileSync(path.join(sourceDir, 'package.json'), '{}');
    }
    fs.writeFileSync(path.join(profile, 'package.json'), profileJson ?? JSON.stringify({ name: 'profile', dependencies: deps }));
    const moduleDir = path.join(profile, 'node_modules', PLUGIN.name);
    if (link === 'correct') fs.symlinkSync(sourceDir, moduleDir, LINK_TYPE);
    else if (link === 'wrong') {
        const other = path.join(workspace, 'another-src');
        fs.mkdirSync(other, { recursive: true });
        fs.symlinkSync(other, moduleDir, LINK_TYPE);
    }
    else if (link === 'copy') fs.mkdirSync(moduleDir, { recursive: true });
    if (link === 'correct' || link === 'wrong') {
        // The fixture has to be a link before any verdict about links can be judged. This failed
        // on a loaded suite and passed alone on this machine (2026-12-28, cause unknown), so the
        // error names which half went wrong instead of blaming the code under test.
        const made = fs.lstatSync(moduleDir, { throwIfNoEntry: false });
        if (made === null || !made.isSymbolicLink())
            // A node started from MSYS bash reports a junction as a plain directory, so this throws
            // on a healthy tree when the suite is run from that shell (measured 2026-12-28: pwsh says
            // isSymbolicLink true, MSYS bash says false for the same call). The message names the cure.
            throw new Error('the fixture is not a link (run this suite from pwsh, not MSYS bash): ' + JSON.stringify({ moduleDir, sourceDir, tmpdir: os.tmpdir(), isDirectory: made?.isDirectory() ?? null }));
    }
    return { workspace, profile };
}

const verdictFor = (options) => linkVerdict(PLUGIN, { ...options, dependencies: readDependencies(options.profile).dependencies });

test('a plugin the profile does not install is skipped, not failed', (t) => {
    const at = tree(t);
    const verdict = verdictFor(at);
    assert.equal(verdict.status, 'skipped', 'unmounting a plugin keeps its source, so it must not turn the gate red');
});

test('a declared plugin that is not installed is a failure', (t) => {
    const at = tree(t, { deps: { 'dsh-memory': 'link:E:/ws/dsh-memory' } });
    const verdict = verdictFor(at);
    assert.equal(verdict.status, 'failed');
    assert.match(verdict.message, /profile entry is missing/u);
});

test('a link pointing at another source is a failure that names both paths', (t) => {
    const at = tree(t, { deps: { 'dsh-memory': 'link:E:/ws/dsh-memory' }, link: 'wrong' });
    const verdict = verdictFor(at);
    assert.equal(verdict.status, 'failed');
    assert.match(verdict.message, /points elsewhere/u);
    assert.match(verdict.message, /expected .*dsh-memory/u, 'the reader needs the source it should have pointed at');
});

test('a linked plugin that is not declared still passes', (t) => {
    const at = tree(t, { link: 'correct' });
    assert.equal(verdictFor(at).status, 'ok', 'the link is there; a missing dependency entry is not a broken plugin');
});

test('a copied directory is refused: a copy stops tracking the source', (t) => {
    const at = tree(t, { deps: { 'dsh-memory': 'link:E:/ws/dsh-memory' }, link: 'copy' });
    const verdict = verdictFor(at);
    assert.equal(verdict.status, 'failed');
    assert.match(verdict.message, /is not a link/u);
});

test('a missing source is named before the link is judged', (t) => {
    const at = tree(t, { deps: { 'dsh-memory': 'link:E:/ws/dsh-memory' }, source: false });
    const verdict = verdictFor(at);
    assert.equal(verdict.status, 'failed');
    assert.match(verdict.message, /live plugin source is missing/u);
});

test('an unreadable profile package.json is reported instead of read as empty', (t) => {
    const at = tree(t, { profileJson: '{ not json' });
    const report = liveLinkReport({ workspace: at.workspace, profile: at.profile, plugins: [PLUGIN] });
    assert.equal(report.ok, 0);
    assert.equal(report.failed.length, 1);
    assert.match(report.failed[0], /unreadable/u, 'a broken package.json would otherwise read as "nothing declared" and skip every plugin');
});

test('the plugin list is the six AGENTS.md names, with unique link names', () => {
    assert.equal(LIVE_PLUGINS.length, 6);
    const names = LIVE_PLUGINS.map((plugin) => plugin.name);
    assert.equal(new Set(names).size, names.length, 'two entries for one link name would check the same directory twice');
    assert.deepEqual(LIVE_PLUGINS.find((plugin) => plugin.name === 'dsh-prompt-forge-local')?.source, 'dsh-prompt-forge', 'the profile key and the directory differ for this one');
});

test('path comparison follows the platform', () => {
    assert.equal(normalizePath('E:/ws/dsh-memory'), normalizePath('E:\\ws\\dsh-memory\\'));
    if (process.platform === 'win32') assert.equal(normalizePath('E:/WS/Dsh-Memory'), normalizePath('E:/ws/dsh-memory'), 'windows folds case');
    else assert.notEqual(normalizePath('/WS/Dsh-Memory'), normalizePath('/ws/dsh-memory'), 'posix does not');
});

test('the document that calls these plugins running names the same six', (t) => {
    const agents = path.resolve(ROOT, '..', 'AGENTS.md');
    if (!fs.existsSync(agents)) {
        t.skip('AGENTS.md lives beside the checkout, not inside it (CI has no workspace copy)');
        return;
    }
    const listed = [...fs.readFileSync(agents, 'utf8').matchAll(/^(dsh-[a-z-]+)\//gmu)].map((hit) => hit[1]).sort();
    const checked = LIVE_PLUGINS.map((plugin) => plugin.source).sort();
    assert.deepEqual(checked, listed, 'the list here and the list AGENTS.md calls running code must not drift apart');
});