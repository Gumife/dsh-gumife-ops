/**
 * Whether this session changed the workspace, read from the session's own transcript.
 *
 * The gate had no way to tell "this conversation is editing the code" from "this conversation is
 * answering a question", so it armed itself on a spoken phrase and a session that never said it
 * went unprotected. The agent's surface cannot answer it either: a census of a live session found
 * 70 nodes, 29 of them user messages, and no tool name anywhere (2026-12-30).
 *
 * The transcript can. DSH appends one zstd frame per line to
 * `<dsh home>/sessions/<slug>/<session id>/session.v4.jsonl.zstd`, and a tool call is an event of
 * type `tool/<id>` whose `data.name` is the tool. Neither the transcript nor its encoding is a
 * public interface, so every failure here returns "no evidence" instead of throwing: the caller
 * falls back to the spoken switch and records that it did.
 */
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { dshHome } from '../paths.js';

/** The zstd frame magic; frames are independent, so the tail can be decoded on its own. */
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
/** How much of the transcript tail to scan; a few frames is enough for one turn's tool calls. */
const TAIL_BYTES = 512 * 1024;
/** How many trailing frames to decode when the newest one does not carry the answer. */
const TAIL_FRAMES = 8;
/**
 * Tools whose call means the workspace was changed on purpose.
 *
 * Shell is deliberately absent: `ops_bash` and `pwsh` are how this workspace is inspected and
 * tested far more often than it is written, and counting them would arm the gate for a session
 * that only ran `git status`. The cost of that choice is stated in the caller's decline reason, so
 * a session that writes through the shell can be recognised from the ledger as unprotected.
 */
const WRITE_TOOLS = Object.freeze([
    'write', 'write_file', 'edit', 'edit_file', 'apply_patch', 'replace', 'copy', 'move', 'remove',
    'ops_write_file', 'ops_edit_file', 'ops_replace', 'ops_copy', 'ops_move', 'ops_remove',
]);

/**
 * The directory name DSH gives one workspace: drive letter, then every path segment joined by `-`.
 *
 * @param {string} cwd - the session workspace.
 * @returns {string} the slug, without checking whether it exists.
 */
export function workspaceSlug(cwd) {
    const flat = String(cwd).replace(/[\\/]+/gu, '-').replace(/:/gu, '').replace(/-+$/u, '');
    return '--' + flat + '--';
}

/**
 * Where one session's transcript lives, or undefined when the workspace slug cannot be formed.
 *
 * @param {string} cwd - the session workspace.
 * @param {string} sessionId - the session's own id.
 * @param {Record<string, string | undefined>} env - environment to read.
 * @returns {string | undefined} the file path; existence is the caller's check.
 */
export function transcriptPath(cwd, sessionId, env = process.env) {
    if (typeof cwd !== 'string' || cwd === '' || typeof sessionId !== 'string' || sessionId === '')
        return undefined;
    return path.join(dshHome(env), 'sessions', workspaceSlug(cwd), sessionId, 'session.v4.jsonl.zstd');
}

/**
 * Decode the trailing frames of a transcript and return their events, oldest first.
 *
 * A frame that fails to decode is skipped rather than failing the whole read: a truncated write is
 * the normal state of a file another process is appending to.
 *
 * @param {string} file - the transcript path.
 * @param {{ maxBytes?: number, frames?: number }} [options] - tail size and frame budget.
 * @returns {object[]} decoded events, best effort.
 */
export function tailEvents(file, options = {}) {
    const maxBytes = options.maxBytes ?? TAIL_BYTES;
    const budget = options.frames ?? TAIL_FRAMES;
    const size = statSync(file).size;
    const startAt = Math.max(0, size - maxBytes);
    const buffer = Buffer.alloc(size - startAt);
    const fd = openSync(file, 'r');
    try {
        readSync(fd, buffer, 0, buffer.length, startAt);
    }
    finally {
        closeSync(fd);
    }
    const starts = [];
    let at = buffer.lastIndexOf(MAGIC);
    while (at >= 0 && starts.length < budget) {
        starts.push(at);
        at = at === 0 ? -1 : buffer.lastIndexOf(MAGIC, at - 1);
    }
    const events = [];
    // Each frame is decoded on its own: feeding a decompressor the rest of the tail makes it
    // reject the trailing frames as garbage, and then nothing decodes at all.
    const ascending = starts.reverse();
    for (let index = 0; index < ascending.length; index += 1) {
        const from = ascending[index];
        const to = index + 1 < ascending.length ? ascending[index + 1] : buffer.length;
        let text;
        try {
            text = zlib.zstdDecompressSync(buffer.subarray(from, to)).toString('utf8');
        }
        catch {
            continue;
        }
        for (const line of text.split(String.fromCharCode(10))) {
            if (line.trim() === '')
                continue;
            try {
                events.push(JSON.parse(line));
            }
            catch { /* a half-written line is not evidence either way */ }
        }
    }
    return events;
}

/**
 * Whether these events contain a write-tool call at or after `since`.
 *
 * @param {object[]} events - decoded transcript events.
 * @param {number} [since] - epoch milliseconds; absent means any time.
 * @returns {boolean} true when the session changed the workspace.
 */
export function wroteWorkspace(events, since) {
    for (const event of events) {
        if (typeof event?.type !== 'string' || !event.type.startsWith('tool/'))
            continue;
        if (typeof since === 'number' && Number.isFinite(since) && typeof event.time === 'number' && event.time < since)
            continue;
        if (WRITE_TOOLS.includes(event?.data?.name))
            return true;
    }
    return false;
}

/**
 * Whether this session wrote its workspace, read from the transcript.
 *
 * @param {string} cwd - the session workspace.
 * @param {string} sessionId - the session's own id.
 * @param {number} [since] - epoch milliseconds; only later calls count.
 * @returns {boolean} true only on positive evidence, through a readable transcript.
 */
export function sessionWroteWorkspace(cwd, sessionId, since) {
    const file = transcriptPath(cwd, sessionId);
    if (file === undefined || !existsSync(file))
        return false;
    return wroteWorkspace(tailEvents(file), since);
}
