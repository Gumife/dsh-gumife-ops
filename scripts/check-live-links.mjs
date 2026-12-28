/**
 * Are the workspace's live plugins mounted, mounted at their own source, and installed at all?
 *
 * This is the check that was missing: verify.ps1 listed five plugins while AGENTS.md named six,
 * and nothing compared the two, so an unmounted plugin read as running code (2026-12-28). The
 * decision lives here now, where a temporary profile can drive every branch red, and verify.ps1
 * calls it -- keeping its own copy only for a machine without node.
 *
 * Three outcomes, because "not installed" and "installed wrong" need different answers: a plugin
 * the profile does not declare is skipped (its source stays where it is), while a link that is
 * declared but missing, a directory copied instead of linked, or a link pointing elsewhere fails.
 */
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Link name in the profile -> source directory in the workspace. One entry per AGENTS.md. */
export const LIVE_PLUGINS = Object.freeze([
    { name: 'dsh-memory', source: 'dsh-memory' },
    { name: 'dsh-model-radar', source: 'dsh-model-radar' },
    { name: 'dsh-gumife-ops', source: 'dsh-gumife-ops' },
    { name: 'dsh-our-free-model', source: 'dsh-our-free-model' },
    { name: 'dsh-prompt-forge-local', source: 'dsh-prompt-forge' },
    { name: 'dsh-restart-activity', source: 'dsh-restart-activity' },
]);

/** Windows folds case and accepts either separator; the comparison has to follow the platform. */
const FOLDS_CASE = process.platform === 'win32';

export function normalizePath(value) {
    const unified = resolve(value).replace(/[\\/]+$/u, '').replace(/\\/gu, '/');
    return FOLDS_CASE ? unified.toLowerCase() : unified;
}

/** The path a link points at, or null when the entry is not a link (a copy, or nothing at all). */
function linkTarget(path) {
    try {
        if (!lstatSync(path).isSymbolicLink()) return null;
        return readlinkSync(path);
    }
    catch {
        return null;
    }
}

/**
 * One plugin's verdict.
 * @param dependencies - the profile's `dependencies` map, read once by the caller.
 * @returns {{ name: string, status: 'ok'|'skipped'|'failed', message?: string }}
 */
export function linkVerdict(plugin, { workspace, profile, dependencies = {} } = {}) {
    const name = plugin.name;
    const sourceDir = resolve(workspace, plugin.source);
    const moduleDir = join(resolve(profile), 'node_modules', name);
    const declared = Object.hasOwn(dependencies, name) && String(dependencies[name]).trim() !== '';
    const installed = existsSync(moduleDir);
    if (!declared && !installed) return { name, status: 'skipped' };
    if (!existsSync(sourceDir))
        return { name, status: 'failed', message: 'live plugin source is missing: ' + sourceDir };
    if (!existsSync(join(sourceDir, 'package.json')))
        return { name, status: 'failed', message: 'live plugin source has no package.json: ' + sourceDir };
    if (!installed)
        return { name, status: 'failed', message: 'profile entry is missing: ' + moduleDir + ' -> ' + sourceDir };
    const target = linkTarget(moduleDir);
    if (target === null)
        return { name, status: 'failed', message: 'profile entry is not a link (a copy breaks the source-of-truth): ' + moduleDir };
    if (normalizePath(target) !== normalizePath(sourceDir))
        return { name, status: 'failed', message: 'profile entry points elsewhere: ' + moduleDir + ' -> ' + target + ' (expected ' + sourceDir + ')' };
    return { name, status: 'ok' };
}

/** The profile's dependency map. An unreadable package.json is reported, not read as empty. */
export function readDependencies(profile) {
    const file = join(resolve(profile), 'package.json');
    if (!existsSync(file)) return { dependencies: {}, error: null };
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        const deps = parsed?.dependencies;
        return { dependencies: deps !== null && typeof deps === 'object' ? deps : {}, error: null };
    }
    catch (error) {
        return { dependencies: {}, error: 'the profile package.json is unreadable: ' + file + ' (' + (error instanceof Error ? error.message : String(error)) + ')' };
    }
}

/** Every verdict plus the summary verify.ps1 counts passes from. */
export function liveLinkReport({ workspace, profile, plugins = LIVE_PLUGINS } = {}) {
    const { dependencies, error } = readDependencies(profile);
    if (error !== null) return { verdicts: [], ok: 0, skipped: [], failed: [error] };
    const verdicts = plugins.map((plugin) => linkVerdict(plugin, { workspace, profile, dependencies }));
    return {
        verdicts,
        ok: verdicts.filter((verdict) => verdict.status === 'ok').length,
        skipped: verdicts.filter((verdict) => verdict.status === 'skipped').map((verdict) => verdict.name),
        failed: verdicts.filter((verdict) => verdict.status === 'failed').map((verdict) => verdict.message),
    };
}

function main(argv) {
    const value = (flag) => { const at = argv.indexOf(flag); return at === -1 ? undefined : argv[at + 1]; };
    const workspace = value('--workspace') ?? process.cwd();
    const profile = value('--profile')
        ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.dsh', 'profiles', 'desktop');
    const report = liveLinkReport({ workspace, profile });
    if (argv.includes('--json')) {
        console.log(JSON.stringify({ ok: report.ok, skipped: report.skipped, failures: report.failed }));
        return report.failed.length === 0 ? 0 : 1;
    }
    for (const verdict of report.verdicts) {
        if (verdict.status === 'ok') console.log('ok   ' + verdict.name);
        else if (verdict.status === 'skipped')
            console.log('SKIP ' + verdict.name + ' is not installed in this profile (no dependency entry, no node_modules entry)');
        else console.log('FAIL ' + verdict.message);
    }
    console.log('live links: ' + report.ok + ' ok, ' + report.skipped.length + ' skipped, ' + report.failed.length + ' failed');
    return report.failed.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)))
    process.exit(main(process.argv.slice(2)));