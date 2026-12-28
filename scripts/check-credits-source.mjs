/**
 * Where the radar looks for its report, and whether that is still true.
 *
 * The three answers live here rather than in verify.ps1 for one reason: a verdict nobody can
 * construct is not a check, it is a habit. verify.ps1 reads live machine state, so its copies
 * of these three could only ever be green. As parameters they can be pointed at a temporary
 * tree and made to fail on purpose.
 *
 * The counting is deliberately unchanged: verify.ps1 calls this once per check, so a single
 * failure still costs exactly one check. The total is not written here -- it said twelve while the
 * gate listed eleven (2026-12-28), and a number in a comment cannot be checked by anything.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/** The radar spawns report.mjs by absolute path, so a missing entry is a silent freeze. */
export function entryVerdict(reportDir) {
    const entry = join(resolve(reportDir), 'report.mjs');
    if (isFile(entry)) return { ok: true };
    return { ok: false, message: 'credits report entry is missing: ' + entry };
}

/** report.mjs imports lib/*.mjs; an empty directory breaks it at spawn, not at import. */
export function modulesVerdict(reportDir) {
    const libDir = join(resolve(reportDir), 'lib');
    let count = 0;
    try { count = readdirSync(libDir).filter((name) => name.endsWith('.mjs')).length; } catch { count = 0; }
    if (count > 0) return { ok: true };
    return { ok: false, message: 'credits report modules are missing: ' + libDir };
}

/**
 * A source.json that is absent is fine: the radar falls back to not refreshing at all. One that
 * is present must name a script that exists, because that field is the only thing tying the
 * radar to the report -- a wrong path freezes latest.json while the badge keeps saying a date.
 */
export function sourceVerdict(sourceJson) {
    if (!isFile(sourceJson)) return { ok: true };
    let record;
    try {
        record = JSON.parse(readFileSync(sourceJson, 'utf8'));
    }
    catch (error) {
        return { ok: false, message: 'source.json is unreadable: ' + sourceJson + ' (' + String(error?.message ?? error) + ')' };
    }
    const script = record?.script;
    if (typeof script !== 'string' || script.trim() === '')
        return { ok: false, message: 'source.json names no script: ' + sourceJson };
    if (!isFile(script))
        return { ok: false, message: 'source.json points at a missing script: ' + script };
    return { ok: true };
}

const CHECKS = { entry: entryVerdict, modules: modulesVerdict, source: sourceVerdict };

function main(argv) {
    const value = (flag) => { const at = argv.indexOf(flag); return at === -1 ? undefined : argv[at + 1]; };
    const which = value('--check');
    const verdict = which === 'source'
        ? sourceVerdict(value('--source') ?? '')
        : CHECKS[which]?.(value('--report') ?? '');
    if (!verdict) {
        console.log('check-credits-source: --check must be entry, modules or source');
        return 2;
    }
    if (verdict.ok) return 0;
    console.log(verdict.message);
    return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)))
    process.exit(main(process.argv.slice(2)));
