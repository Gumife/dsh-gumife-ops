/**
 * What a failed payload listing means, decided in one testable place.
 *
 * The release check must work with two tar flavours that disagree: GNU tar reads `E:\path` as the
 * remote host `E:` and needs `--force-local`, while Windows' bsdtar rejects that option outright. A
 * plain attempt followed by a flagged one covers both, but after that three different faults look
 * identical from the outside -- tar missing, tar that cannot start, and an archive tar cannot read --
 * and a message that names the wrong one sends the operator to the wrong place (2026-12-31 review).
 *
 * @module dsh-ops/release/tar-listing
 */
/**
 * @param plain - the result of `tar -tzf <file>`.
 * @param listed - the result that decided whether to give up (the plain one, or the retry with
 *   `--force-local`).
 * @returns `{ok: true}` or `{ok: false, problem, next}`.
 */
export function classifyTarFailure(plain, listed) {
    if (listed.status === 0)
        return { ok: true };
    // A failure to start leaves status and stderr empty; `error` is then the only evidence.
    if (plain.error !== undefined) {
        const code = String(plain.error?.code ?? 'unknown');
        return {
            ok: false,
            problem: 'tar could not be started (' + code + '), so nothing inspected the archive',
            next: code === 'ENOENT'
                ? 'install tar, or run the release where the archive can be listed'
                : 'tar is on PATH but could not run; check permissions and the output size',
        };
    }
    const first = firstLine(plain);
    // `listed` is only ever `plain` when the plain attempt succeeded, which returns above, so the two
    // results are always different objects here; comparing them was a branch no caller could reach
    // (2026-12-31 review).
    const second = firstLine(listed);
    return {
        ok: false,
        problem: 'tar could not list the archive (' + (first || second || 'no output') + '): nothing verified the payload is excluded',
        next: second !== '' && second !== first
            ? 'both tar forms failed (' + second + '); suspect the archive before the tool'
            : 'the tar on PATH cannot read this archive; confirm it is a valid .tar.gz',
    };
}
/** First line of a tool's stderr, or the empty string. */
function firstLine(result) {
    return (result.stderr || '').trim().split(String.fromCharCode(10))[0];
}
