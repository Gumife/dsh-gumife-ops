#!/usr/bin/env node
/**
 * Sync the entry list of `ops-coverage/mutation-baseline.json`: the files dense enough to matter that still
 * have no mutant, per scope.
 *
 * Scopes are the directories a blocking check can live in, not just `lib/`: the mutation harness
 * itself, `bin/` entry points and `arch/` rules all decide things, and a gate that never proved it
 * can fail is the exact risk `docs/VERIFICATION-INVENTORY.md` exists to name.
 *
 * `SCOPES` is a hand-written list and nothing enumerates top-level directories, so this comment used
 * to promise more than the code does: adding a directory creates an unguarded area that no gate
 * mentions. Files inside the four scopes are covered -- the ratchet names every dense one, and the
 * inventory test makes each recorded file say why it has no mutant -- so the gap is the directory
 * itself, not the files already under it. What is actually enforced is
 * narrower: a scope named in `SCOPES` must exist on disk and must match the recorded thresholds.
 * Measured 2026-12-31 with this file's own counter: `test/` has 366 `.mjs` files, 13 of them past the
 * 50-marker line, and none of them is in this ledger (2026-12-31 review).
 *
 * `--write` rewrites the entry set -- it may add a file that became dense and drop one the table now
 * covers, but it never changes a recorded number; those are hand edits so the diff shows the intent.
 * Without `--write` the script only reports the difference, so it cannot be used to silence a
 * failing ratchet.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUTATIONS } from '../scripts/mutate-gates.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_PATH = path.join(REPO, 'ops-coverage', 'mutation-baseline.json');
/** Each scope carries its own threshold: a 400-line generated client and a 90-line gate script are not the same debt. */
export const SCOPES = Object.freeze({ lib: 50, scripts: 50, bin: 50, arch: 50 });
// How much one uncovered file may grow before the ratchet calls it growth. It is per file, so the
// real headroom is this times the number of recorded files -- measured 2026-12-31: ten files, nine
// of them exactly at their recorded count and the mutation table two markers up, leaving 198.
// The allowance exists because `markerCount` is a coarse proxy: editing a message, adding a branch
// to a covered part of the file, or adding one entry to the table moves it by a few. Without it
// every such edit would demand regenerating the baseline, and the cheap response to that is to
// stop running the ratchet. With it, a single file has to gain more than this to be noticed.
export const GROWTH_ALLOWANCE = 20;

/** Branch, throw and comparison markers -- the same count the ratchet test uses. */
export function markerCount(text) {
    return (text.match(/\b(if|throw|catch)\b|\|\||&&|===|!==/g) ?? []).length;
}

export function scopeFiles(scope) {
    const out = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.(mjs|js)$/u.test(entry.name)) out.push(path.relative(REPO, full).replace(/\\/g, '/'));
        }
    };
    walk(path.join(REPO, scope));
    return out.sort();
}

/** Every file in every scope at or above that scope's threshold that no mutation names. */
export function nakedFiles() {
    const covered = new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')));
    const naked = {};
    for (const [scope, threshold] of Object.entries(SCOPES)) {
        for (const file of scopeFiles(scope)) {
            if (covered.has(file)) continue;
            const marks = markerCount(fs.readFileSync(path.join(REPO, file), 'utf8'));
            if (marks >= threshold) naked[file] = marks;
        }
    }
    return naked;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
    const next = { thresholds: { ...SCOPES }, growthAllowance: GROWTH_ALLOWANCE, files: nakedFiles() };
    const current = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
    const currentFiles = current.files ?? {};
    const added = Object.keys(next.files).filter((file) => !(file in currentFiles));
    const removed = Object.keys(currentFiles).filter((file) => !(file in next.files));
    // Leaving the table has two meanings: a mutant now covers the file, or its density fell below the
    // scope threshold. Only the first is 'covered'; reporting both as such hid a file that had lost
    // its density, and `--write` then deleted its entry without a word (2026-12-31 review).
    const mutantFiles = new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')));
    const covered = removed.filter((file) => mutantFiles.has(file));
    const dropped = removed.filter((file) => !mutantFiles.has(file));
    const grown = Object.keys(next.files).filter((file) => file in currentFiles && next.files[file] > currentFiles[file]);
    const shrank = Object.keys(next.files).filter((file) => file in currentFiles && next.files[file] < currentFiles[file]);
    console.log('naked files', Object.keys(next.files).length, '| new', added.length, '| covered since', covered.length, '| dropped', dropped.length, '| grown', grown.length, '| shrank', shrank.length);
    for (const file of added) console.log('  new     ', file, next.files[file]);
    for (const file of covered) {
        // A deleted file whose mutant entry still names it lands here; saying 'covered' would hide a
        // stale mutant table behind good news (2026-12-31 review).
        const gone = fs.existsSync(path.join(REPO, file)) ? '' : ' (the file is gone; the mutant table is stale)'
        console.log('  covered ', file + gone);
    }
    for (const file of dropped) {
        // The file may also have been deleted: reading it would end the whole report with an exception,
        // which is worse than the silence this branch exists to remove (2026-12-31 review).
        const full = path.join(REPO, file)
        const now = fs.existsSync(full) ? markerCount(fs.readFileSync(full, 'utf8')) : null
        console.log('  dropped ', file, currentFiles[file], '->', now === null ? 'no such file' : now,
            now === null ? '(the file is gone)' : '(below the scope threshold now)')
    }
    for (const file of grown) console.log('  grown   ', file, currentFiles[file], '->', next.files[file]);
    // A file that shrank leaves its recorded number above the tree, which quietly widens the tripwire
    // by the difference; nothing else reports it (2026-12-31 review).
    for (const file of shrank)
        console.log('  shrank  ', file, currentFiles[file], '->', next.files[file], '(lower it by hand)');
    if (process.argv.includes('--write')) {
        // One `--write` rewrote all ten numbers: it absorbed unaudited growth into the baseline and
        // silently reverted every hand decision (the recorded 312 for ptc.js, the corrected 1159
        // here). It may add the files that became dense and drop the ones the table now covers;
        // changing an existing number stays a hand edit, so the diff shows the intent (2026-12-31).
        for (const file of Object.keys(next.files))
            if (file in currentFiles)
                next.files[file] = currentFiles[file];
        fs.writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 2) + '\n');
        console.log('written', BASELINE_PATH, '| existing numbers kept; change them by hand');
    }
}
