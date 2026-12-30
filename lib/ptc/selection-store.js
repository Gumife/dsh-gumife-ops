/**
 * Which on-demand APIs a session has loaded, kept on disk so a restart does not lose them.
 *
 * The loaded set is a Set built when the row mounts: a host restart, and a context compaction, both
 * leave it empty, and the only record of what was loaded lived in the conversation. After every
 * restart the tools this session had been using were gone, and the only way back was to notice and
 * reload them by hand (2026-12-30).
 *
 * The store is deliberately small and forgiving: per-session names, a bounded count, and every
 * failure returns "nothing remembered" rather than throwing -- a broken or unwritable file must not
 * stop a load from working, it only stops it from being remembered.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { dshHome } from '../paths.js';

/** How many APIs one session may remember; a load is 1-5 names, so this is several rounds. */
export const MAX_NAMES = 16;
/** How many sessions are kept; the oldest entry is dropped first. */
export const MAX_SESSIONS = 64;

/**
 * Where the file lives.
 *
 * @param {Record<string, string | undefined>} env - environment to read.
 * @returns {string} the path, whether or not it exists.
 */
export function storePath(env = process.env) {
    return path.join(dshHome(env), 'dsh-ops', 'sdk-selection.json');
}

/**
 * Read the remembered names for one session.
 *
 * @param {string} sessionId - the session's own id.
 * @param {Record<string, string | undefined>} env - environment to read.
 * @returns {string[]} remembered names, oldest first; empty on any unreadable state.
 */
export function remembered(sessionId, env = process.env) {
    if (typeof sessionId !== 'string' || sessionId === '')
        return [];
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(storePath(env), 'utf8'));
    }
    catch {
        return [];
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
        return [];
    const names = parsed[sessionId];
    // The cap is enforced on write, but this file is user-editable: a hand-written long list must
    // not become a queue of hundreds of loads on the next turn (2026-12-30 review).
    return Array.isArray(names)
        ? names.filter((name) => typeof name === 'string').slice(-MAX_NAMES)
        : [];
}

/**
 * Remember the names one session has loaded now, replacing what was there.
 *
 * @param {string} sessionId - the session's own id.
 * @param {string[]} names - the APIs currently selected, in any order.
 * @param {Record<string, string | undefined>} env - environment to write through.
 * @returns {boolean} whether the file was written; a failure is not an error for the caller.
 */
export function remember(sessionId, names, env = process.env) {
    if (typeof sessionId !== 'string' || sessionId === '')
        return false;
    const next = {};
    let parsed = {};
    try {
        parsed = JSON.parse(readFileSync(storePath(env), 'utf8')) ?? {};
    }
    catch { /* no file yet, or unreadable: start from nothing rather than fail the load */ }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
        parsed = {};
    // The newest session goes last, so dropping the oldest entry is dropping the first key.
    for (const [id, value] of Object.entries(parsed))
        if (id !== sessionId && Array.isArray(value))
            next[id] = value;
    next[sessionId] = [...new Set(names.filter((name) => typeof name === 'string'))].slice(-MAX_NAMES);
    const trimmed = Object.fromEntries(Object.entries(next).slice(-MAX_SESSIONS));
    try {
        const target = storePath(env);
        mkdirSync(path.dirname(target), { recursive: true });
        const scratch = target + '.tmp';
        writeFileSync(scratch, JSON.stringify(trimmed, null, 2) + String.fromCharCode(10));
        renameSync(scratch, target);
        return true;
    }
    catch {
        return false;
    }
}
