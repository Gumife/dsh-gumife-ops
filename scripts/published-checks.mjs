/**
 * The three verdicts `verify-published.mjs` makes, as functions.
 *
 * The script itself is an integration action: it needs the network, a real release and a local
 * pack, so its own run cannot be made to fail on purpose. Two of these three can be wrong without
 * any error being printed -- a mis-parsed remote turns the whole check into a skip, and a mis-read
 * doctor summary turns a failure into a pass -- so they live here where a fabricated input is cheap.
 */
import { join } from 'node:path';

/**
 * `owner/repo` from an origin remote, or null when it is not one.
 *
 * The remote in this checkout is spelled `ssh://git@ssh.github.com:443/<owner>/<repo>.git`, which
 * `gh` cannot infer a repository from; it is parsed here instead.
 * @returns {{ owner: string, repo: string } | null}
 */
export function parseOrigin(origin) {
    const parsed = /[/:]([^/:]+)\/([^/]+?)(?:\.git)?$/u.exec(String(origin ?? '').trim());
    return parsed === null ? null : { owner: parsed[1], repo: parsed[2] };
}

/** The `owner/repo` string `gh --repo` takes, or null when the remote says nothing. */
export function repositoryOf(origin) {
    const parsed = parseOrigin(origin);
    return parsed === null ? null : parsed.owner + '/' + parsed.repo;
}

/**
 * Which directory inside an unpacked archive holds the manifest.
 *
 * The archive is flat (paths relative to the package root); an older one had a single prefix
 * directory. Both are read, and whichever holds package.json is the root.
 */
export function archiveRoot(archiveDir, packageName, exists) {
    const prefixed = join(archiveDir, packageName);
    return exists(join(prefixed, 'package.json')) ? prefixed : archiveDir;
}

/**
 * Whether the unpacked doctor run passed, plus the line it is judged by.
 *
 * Both halves matter: a zero exit with a report that does not say `0 fail` is not a pass, and a
 * non-zero exit is a failure however cheerful the summary looks.
 * @returns {{ ok: boolean, summary: string }}
 */
export function doctorVerdict(status, stdout) {
    const summary = String(stdout ?? '').trim().split('\n').filter((line) => line.includes('summary')).pop() ?? '';
    return { ok: status === 0 && summary.includes('0 fail'), summary };
}
