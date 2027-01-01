/**
 * A file the session just grepped is inspected from the hit window, not from line 1.
 *
 * The tool description says to feed grep line numbers into offset/limit, and the measured
 * read/search ratio says talk alone does not hold. This remembers where grep put the matches
 * for a few minutes and rewrites a whole-file inspect into that window. An explicit offset or
 * limit passes through untouched; a file grep never named is never touched.
 */
import path from 'node:path';

export const TTL_MS = 5 * 60 * 1000;
export const PAD_LINES = 15;
const MAX_SPAN = 200;

const hits = new Map();

/** Forget one session's remembered hits (tests and long-lived sessions). */
function forget(session) {
    hits.delete(String(session ?? ''));
}

/** Remember the line numbers grep reported, keyed by the absolute path grep printed. */
export function noteHits(session, items, now = Date.now()) {
    if (!Array.isArray(items) || items.length === 0)
        return;
    const byFile = hits.get(String(session ?? '')) ?? new Map();
    for (const item of items) {
        if (!item || typeof item.path !== 'string' || !Number.isInteger(item.line) || item.line < 1)
            continue;
        const entry = byFile.get(item.path) ?? { lines: [], at: now };
        entry.lines.push(item.line);
        entry.at = now;
        byFile.set(item.path, entry);
    }
    if (byFile.size > 0)
        hits.set(String(session ?? ''), byFile);
}

const FOLDS = process.platform === 'win32';
const normalized = (value) => {
    const text = path.resolve(String(value)).split(path.sep).join('/');
    return text.startsWith('//?/') ? text.slice(4) : text;
};
const key = (value) => (FOLDS ? normalized(value).toLowerCase() : normalized(value));

/** The first cluster of hits, padded, bounded: one page around what the search named. */
function windowFor(lines) {
    const sorted = [...lines].sort((a, b) => a - b);
    const head = [sorted[0]];
    for (const line of sorted.slice(1)) {
        if (line - head[head.length - 1] > PAD_LINES * 2)
            break;
        head.push(line);
    }
    const start = Math.max(1, head[0] - PAD_LINES);
    const end = Math.min(head[head.length - 1] + PAD_LINES, start + MAX_SPAN - 1);
    return { offset: start, limit: end - start + 1 };
}

/** Rewrite a whole-file inspect of a grepped file; anything else comes back unchanged. */
export function landedArgs(session, tool, args, cwd, now = Date.now()) {
    if (tool !== 'inspect_local_file' || !args || typeof args.path !== 'string')
        return args;
    if (args.offset !== undefined || args.limit !== undefined || args.view === 'hex')
        return args;
    const table = hits.get(String(session ?? ''));
    if (!table)
        return args;
    const target = key(path.resolve(cwd ?? '', args.path));
    for (const [file, entry] of table) {
        if (key(file) !== target)
            continue;
        if (now - entry.at > TTL_MS)
            return args;
        const window = windowFor(entry.lines);
        return { ...args, offset: window.offset, limit: window.limit };
    }
    return args;
}