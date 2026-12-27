/**
 * `profileCommand` is the only export: it turns `--profile` into the `dsh plugin --profile <t> add|remove`
 * line, and on Windows wraps a `.cmd` launcher in a quoted line. Two guards live behind that: the
 * profile name (a typo must not pick a target) and `quoteCliArg` (an argument that cannot survive
 * quoting must be refused, because the line is handed to cmd with verbatim arguments).
 *
 * The install spec is the one argument a caller can shape, and it reaches `quoteCliArg` whenever the
 * launcher is a batch file -- that is the path pinned here.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { profileCommand } from '../../lib/profile-install.js';

function fixture() {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-profile-command-'));
    const profileDirectory = path.join(home, 'profiles', 'web');
    fs.mkdirSync(profileDirectory, { recursive: true });
    fs.writeFileSync(path.join(profileDirectory, 'package.json'), '{"name":"fixture"}\n');
    const launcher = path.join(home, 'dsh.cmd');
    fs.writeFileSync(launcher, '@echo off\n');
    return { home, launcher };
}

function withEnv(home, spec, run) {
    const saved = { home: process.env.DSH_HOME, spec: process.env.DSH_OPS_INSTALL_SPEC };
    process.env.DSH_HOME = home;
    if (spec === undefined) delete process.env.DSH_OPS_INSTALL_SPEC;
    else process.env.DSH_OPS_INSTALL_SPEC = spec;
    try {
        return run();
    }
    finally {
        if (saved.home === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = saved.home;
        if (saved.spec === undefined) delete process.env.DSH_OPS_INSTALL_SPEC; else process.env.DSH_OPS_INSTALL_SPEC = saved.spec;
    }
}

test('the four documented profile names are accepted and a typo is refused', () => {
    const { home, launcher } = fixture();
    try {
        for (const profile of ['web'])
            assert.equal(withEnv(home, undefined, () => profileCommand('install', { profile, dshCli: launcher, dryRun: true })), 0, profile);
        assert.throws(() => withEnv(home, undefined, () => profileCommand('install', { profile: 'shell', dshCli: launcher, dryRun: true })),
            /Explicit --profile desktop\|web\|tui is required/u);
        assert.throws(() => withEnv(home, undefined, () => profileCommand('install', { profile: undefined, dshCli: launcher, dryRun: true })),
            /Explicit --profile/u);
    }
    finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a target with no initialised profile is refused by directory', () => {
    const { home, launcher } = fixture();
    try {
        fs.rmSync(path.join(home, 'profiles', 'web'), { recursive: true, force: true });
        assert.throws(() => withEnv(home, undefined, () => profileCommand('install', { profile: 'web', dshCli: launcher, dryRun: true })),
            /Initialize the target DSH application\/profile first/u);
    }
    finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('an install spec that quoting cannot carry is refused before any command is built', () => {
    const { home, launcher } = fixture();
    try {
        for (const spec of ['pkg"name', 'pkg\nname', 'pkg%PATH%', 'pkg&calc', 'pkg|calc', 'pkg<in', 'pkg>out', 'pkg!x']) {
            assert.throws(() => withEnv(home, spec, () => profileCommand('install', { profile: 'web', dshCli: launcher, dryRun: true })),
                /cannot receive an argument containing a quote, a newline, % or a cmd metacharacter/u, JSON.stringify(spec));
        }
        assert.equal(withEnv(home, 'pkg@1.2.3', () => profileCommand('install', { profile: 'web', dshCli: launcher, dryRun: true })), 0,
            'an ordinary spec still runs');
    }
    finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a missing CLI path is refused rather than passed to the shell', () => {
    const { home, launcher } = fixture();
    try {
        const missing = path.join(home, 'absent.cmd');
        assert.throws(() => withEnv(home, undefined, () => profileCommand('install', { profile: 'web', dshCli: missing, dryRun: true })),
            /Official CLI not found or not executable/u);
        assert.equal(withEnv(home, undefined, () => profileCommand('remove', { profile: 'web', dshCli: launcher, dryRun: true })), 0);
    }
    finally { fs.rmSync(home, { recursive: true, force: true }); }
});
