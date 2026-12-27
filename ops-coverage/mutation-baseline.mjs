#!/usr/bin/env node
/**
 * Regenerate `ops-coverage/mutation-baseline.json`: the list of lib files dense enough to matter
 * that still have no mutant. The ratchet test refuses a new one and refuses a stale entry, so this
 * list can only shrink -- regenerating it is only correct after adding mutants, never to silence
 * a failure. `--write` rewrites the file; without it the script only reports the difference.
 *
 * Why a marker count and not a line count: a file is worth a mutant when it decides things, and
 * the cheapest machine-readable stand-in for "decides things" is how many branches, throws and
 * comparisons it contains. It is a heuristic, and it is stated here so it can be argued with.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUTATIONS } from '../scripts/mutate-gates.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_PATH = path.join(REPO, 'ops-coverage', 'mutation-baseline.json');
export const THRESHOLD = 50;
export const GROWTH_ALLOWANCE = 20;

/** Branch, throw and comparison markers -- the same count the ratchet test uses. */
export function markerCount(text) {
    return (text.match(/\b(if|throw|catch)\b|\|\||&&|===|!==/g) ?? []).length;
}

export function libFiles() {
    const out = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.js')) out.push(path.relative(REPO, full).replace(/\\/g, '/'));
        }
    };
    walk(path.join(REPO, 'lib'));
    return out.sort();
}

/** Every lib file at or above the threshold that no mutation names. */
export function nakedFiles() {
    const covered = new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')));
    const naked = {};
    for (const file of libFiles()) {
        if (covered.has(file)) continue;
        const marks = markerCount(fs.readFileSync(path.join(REPO, file), 'utf8'));
        if (marks >= THRESHOLD) naked[file] = marks;
    }
    return naked;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
    const next = { threshold: THRESHOLD, growthAllowance: GROWTH_ALLOWANCE, files: nakedFiles() };
    const current = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
    const added = Object.keys(next.files).filter((file) => !(file in current.files));
    const removed = Object.keys(current.files).filter((file) => !(file in next.files));
    const grown = Object.keys(next.files).filter((file) => file in current.files && next.files[file] > current.files[file]);
    console.log('naked files', Object.keys(next.files).length, '| new', added.length, '| covered since', removed.length, '| grown', grown.length);
    for (const file of added) console.log('  new     ', file, next.files[file]);
    for (const file of removed) console.log('  covered ', file);
    for (const file of grown) console.log('  grown   ', file, current.files[file], '->', next.files[file]);
    if (process.argv.includes('--write')) {
        fs.writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 2) + '\n');
        console.log('written', BASELINE_PATH);
    }
}
