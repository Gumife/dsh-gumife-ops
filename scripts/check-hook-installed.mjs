/**
 * Is the pre-push hook installed where git will actually look for it?
 *
 * This lived only in verify.ps1, which sits outside the repository and inspects live machine
 * state: its failure could never be constructed in CI, so it was green because nobody had
 * broken it rather than because anyone had watched it go red. Moving the decision here makes
 * it testable and mutable like every other gate. verify.ps1 keeps a copy for a machine with
 * no node; that copy runs only when node is absent.
 */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOOK_RELATIVE = '.githooks/pre-push';
export const HOOKS_PATH = '.githooks';

/** A hook has to be a file: git never runs a directory that sits at that path. */
const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/** What git config --get core.hooksPath answers, with "not a repository" reading as empty. */
function configuredHooksPath(repo) {
    try {
        return execFileSync('git', ['-C', repo, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).trim();
    }
    catch {
        return '';
    }
}

/** @returns {{ ok: boolean, message?: string }} the first thing wrong, or ok when both hold. */
export function checkHookInstalled(repo, options = {}) {
    const root = resolve(repo);
    const hook = join(root, options.hookRelative ?? HOOK_RELATIVE);
    if (!isFile(hook))
        return { ok: false, message: 'pre-push hook is missing: ' + hook };
    const expected = options.hooksPath ?? HOOKS_PATH;
    const actual = configuredHooksPath(root);
    if (actual !== expected)
        return { ok: false, message: "core.hooksPath is '" + actual + "', not '" + expected + "' -- the pre-push hook is inert" };
    return { ok: true };
}

function main(argv) {
    const at = argv.indexOf('--repo');
    const repo = at === -1 ? process.cwd() : argv[at + 1];
    const result = checkHookInstalled(repo);
    if (result.ok) {
        console.log('hook: installed and wired (' + HOOKS_PATH + ')');
        return 0;
    }
    console.log(result.message);
    return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)))
    process.exit(main(process.argv.slice(2)));
