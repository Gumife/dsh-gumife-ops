/**
 * Two questions, both asked by a gate rather than by memory: *which* dense files have no mutant,
 * and *why* each one is still that way. The second question is the one that gets skipped -- a bare
 * file list rots into a bookmark, and the next reader cannot tell whether it was judged or merely
 * forgotten. So every debt entry carries its reason, and the list may only shrink.
 *
 * A file that is structurally untestable belongs in `docs/VERIFICATION-INVENTORY.md` with the
 * obstacle named; a file that could be covered belongs here with the reason it still is not.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MUTATIONS } from '../../scripts/mutate-gates.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const MIN_REASON = 16;

/** Dense, uncovered, and coverable: each entry is a task, and the reason says why it still is one. */
const DEBT = Object.freeze([
]);

const debtFiles = () => DEBT.map((entry) => entry.file);

function nakedFiles() {
    const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'ops-coverage', 'mutation-baseline.json'), 'utf8'));
    const raw = baseline.naked ?? baseline.files ?? [];
    const rows = Array.isArray(raw) ? raw : Object.entries(raw).map(([file]) => ({ file }));
    return rows.map((row) => row.file ?? row[0]).filter((file) => typeof file === 'string');
}

test('every uncovered dense file is either documented as untestable or listed as debt', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const unaccounted = nakedFiles().filter((file) => !inventory.includes(file) && !debtFiles().includes(file));
    assert.deepEqual(unaccounted, [], 'name these in VERIFICATION-INVENTORY.md with a reason, or cover them: ' + unaccounted.join(', '));
});

test('the debt list only shrinks: every entry still has no mutant', () => {
    const naked = new Set(nakedFiles());
    const stale = debtFiles().filter((file) => !naked.has(file));
    assert.deepEqual(stale, [], 'these are covered or gone now; remove them from DEBT: ' + stale.join(', '));
});

test('every debt entry says why it is still debt', () => {
    const thin = DEBT.filter((entry) => typeof entry.why !== 'string' || entry.why.trim().length < MIN_REASON);
    assert.deepEqual(thin.map((entry) => entry.file), [],
        'a file name alone is a bookmark, not a judgement; write the reason in DEBT: ' + thin.map((entry) => entry.file).join(', '));
});

test('a documented file is documented with a reason, not just a name', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    for (const file of nakedFiles()) {
        if (debtFiles().includes(file)) continue;
        const at = inventory.indexOf(file);
        assert.notEqual(at, -1, file + ' must be named in the inventory');
        const row = inventory.slice(Math.max(0, inventory.lastIndexOf('\n', at)), inventory.indexOf('\n', at));
        assert.ok(row.length > file.length + 12, file + ' is named without a reason: ' + row.trim());
    }
});
// The untestable list is a judgement about today. When one of those files later gains a mutant it
// leaves the naked set, so nothing checked its row again -- the entry would sit there claiming a
// module cannot be tested while the mutation table proves it is covered (2026-12-28).
/** The sections that name untestable files: one is a table of its own, the rest are numbered. */
const UNTESTABLE_SECTION = /^#{2,3} .*(?:结构性不可测|第[一二三四五六]类)/u;

test('no file in the untestable list has since gained a mutant', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const sections = inventory.split(/\n(?=#{2,3} )/u).filter((chunk) => UNTESTABLE_SECTION.test(chunk));
    assert.ok(sections.length >= 4, 'the untestable sections are still there, saw ' + sections.length);
    const named = sections.flatMap((chunk) => [...chunk.matchAll(/^\| `((?:lib|bin|scripts)\/[^`]+)`/gmu)].map((row) => row[1]));
    assert.ok(named.length > 0, 'the untestable sections still name files in tables');
    const mutated = new Set(MUTATIONS.map((mutation) => String(mutation.file)));
    assert.deepEqual(named.filter((file) => mutated.has(file)), [],
        'these are covered now, so they no longer belong in the untestable list');
});
// The C-level table means "only a human can make it fail, because the decision lives outside the
// repository". Once a decision moves in, its message starts appearing under scripts/ and the row
// silently keeps claiming it cannot be tested -- five live-plugin rows said exactly that while
// scripts/check-live-links.mjs decided them and five mutants proved it (2026-12-28).
const C_LEVEL_HEADING = '## 三、仓库外、只能人工';

test('a C-level row names something the repository does not already decide', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const at = inventory.indexOf(C_LEVEL_HEADING);
    assert.ok(at > 0, 'the C-level section moved; update this test');
    const rest = inventory.slice(at);
    const end = rest.indexOf('\n## ', 4);
    const section = end === -1 ? rest : rest.slice(0, end);
    const fragments = section.split('\n')
        .filter((line) => /^\| `/u.test(line))
        // A row that already says the decision moved in is documentation, not a C-level claim.
        .filter((line) => !/已下沉|已升级/u.test(line))
        // The first cell is the claim; later cells describe the trigger and can name repo paths.
        .flatMap((line) => [...(line.split('|')[1] ?? '').matchAll(/`([^`]+)`/gu)].map((match) => match[1]))
        .flatMap((text) => text.split(' / '))
        .map((text) => text.trim())
        .filter((text) => text.length >= 12 && !/[*<>]/u.test(text));
    assert.ok(fragments.length >= 2, 'the C-level table still names failure messages, saw ' + fragments.length);
    const scripts = fs.readdirSync(path.join(ROOT, 'scripts'))
        .filter((name) => name.endsWith('.mjs'))
        .map((name) => fs.readFileSync(path.join(ROOT, 'scripts', name), 'utf8'))
        .join('\n');
    const moved = fragments.filter((text) => scripts.includes(text));
    assert.deepEqual(moved, [], 'these are decided inside the repository now, so they are not C-level: ' + moved.join(', '));
});

// The overview table answers "how much of lib/ has a mutant behind it", and it was a day of work
// out of date: it claimed 47 files and 29% of judgements while the tree had 103 and 68%. A number
// that understates the work misleads as much as one that overstates it, because it decides whether
// starting the next round looks worth it (2026-12-28).
test('the coverage table is what the tree measures today', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const cells = new Map([...inventory.matchAll(/^\| ([^|]+?) \| ([^|]+?) \|/gmu)].map((match) => [match[1].trim(), match[2].trim()]));
    const numberAfter = (label) => {
        const cell = cells.get(label);
        if (cell === undefined) return undefined;
        const digits = cell.replace(/,/gu, '').match(/\d+/u);
        return digits === null ? undefined : Number(digits[0]);
    };
    const walk = (dir, out = []) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full, out);
            else if (/\.(?:mjs|js|cjs)$/u.test(entry.name)) out.push(full);
        }
        return out;
    };
    const libFiles = walk(path.join(ROOT, 'lib'));
    const judgements = (file) => fs.readFileSync(file, 'utf8').split('if (').length - 1;
    const perFile = new Map(libFiles.map((file) => [path.relative(ROOT, file).split(path.sep).join('/'), judgements(file)]));
    const mutated = new Set(MUTATIONS.map((mutation) => String(mutation.file ?? '')));
    const covered = [...perFile.entries()].filter(([file]) => mutated.has(file));
    const tests = fs.readdirSync(path.join(ROOT, 'test', 'local')).filter((name) => name.endsWith('.test.mjs'));
    // Counting "the file mentions ../../lib/" makes this gate count itself: its own source carries
    // the literal. Only a real import statement marks a test that reaches into lib/ (2026-12-28).
    const IMPORT_RE = /(?:from\s*|import\s*\(\s*)['"]\.\.\/\.\.\/lib\//u;
    const importing = tests.filter((name) => IMPORT_RE.test(fs.readFileSync(path.join(ROOT, 'test', 'local', name), 'utf8')));
    const measured = {
        '`lib/` 文件': libFiles.length,
        '`if (` 判定点': [...perFile.values()].reduce((sum, count) => sum + count, 0),
        '至少有一条变异指向的文件': covered.length,
        '这些文件持有的判定点': covered.reduce((sum, [, count]) => sum + count, 0),
        '测试文件': tests.length,
        '其中 import 了 `lib/` 模块': importing.length,
        '其余（不 import lib）': tests.length - importing.length,
    };
    const wrong = Object.entries(measured)
        .filter(([label, value]) => numberAfter(label) !== value)
        .map(([label, value]) => label + ': says ' + String(numberAfter(label)) + ', measures ' + String(value));
    assert.deepEqual(wrong, [], 'recount and update the overview table: ' + wrong.join(' | '));
});
// The judgement column is a measurement, not a memory. It has one definition -- the number of
// `if (` occurrences -- and this gate recomputes it, so a code change cannot leave a stale number
// ranking a module as the densest one. Before this, six of thirteen rows disagreed with their own
// file, the worst by a factor of three (2026-12-28).
test('every judgement count is what the file actually contains', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const rows = [...inventory.matchAll(/^\| `((?:lib|bin|scripts)\/[^`]+)` \| (\d+) \|/gmu)]
        .map((match) => ({ file: match[1], claimed: Number(match[2]) }));
    assert.ok(rows.length >= 10, 'the density table still exists, saw ' + rows.length);
    const wrong = rows
        .map((row) => ({
            ...row,
            // The same definition the document publishes, so `grep -o 'if (' | wc -l` reproduces
            // this gate's answer. The looser /if\s*\(/ counted `if(` too, and on the generated
            // bundle that difference was two judgements nobody could see (2026-12-28).
            actual: (fs.readFileSync(path.join(ROOT, row.file), 'utf8').match(/if \(/gu) ?? []).length,
        }))
        .filter((row) => row.claimed !== row.actual)
        .map((row) => row.file + ': says ' + row.claimed + ', has ' + row.actual);
    assert.deepEqual(wrong, [], 'recount and update the table: ' + wrong.join('; '));
});

// The overview total was the one number in that section nobody recomputed: every row under it is
// checked one by one, so a row that drifts is caught, while their sum could say anything at all
// (it still agreed on 2026-12-28 -- by luck, since nothing recomputed it).
test('the overview total is the sum of the files it describes', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const claimed = [...inventory.matchAll(/^\| `if \(` 判定点 \| ([\d,]+) \|/gmu)]
        .map((match) => Number(match[1].replace(/,/gu, '')));
    assert.equal(claimed.length, 1, 'the overview still states exactly one total');
    const collect = (directory, out = []) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const full = path.join(directory, entry.name);
            if (entry.isDirectory()) collect(full, out);
            else if (entry.name.endsWith('.js')) out.push(full);
        }
        return out;
    };
    const total = collect(path.join(ROOT, 'lib'))
        .reduce((sum, file) => sum + (fs.readFileSync(file, 'utf8').match(/if \(/gu) ?? []).length, 0);
    assert.equal(claimed[0], total, 'recount the overview total: it says ' + claimed[0] + ', the files have ' + total);
});

// The line column was computed with `split('\n')`, which counts the trailing empty string as a row,
// so five rows were uniformly one too high while the sixth had really drifted by twelve. A column
// that is one off everywhere looks like a rounding convention and gets believed (2026-12-28).
test('the density table counts lines the way wc -l does', () => {
    const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFICATION-INVENTORY.md'), 'utf8');
    const rows = [...inventory.matchAll(/^\| `((?:lib|bin|scripts)\/[^`]+)` \| \d+ \| ([^|]+?) \|/gmu)]
        .map((match) => ({ file: match[1], claimed: match[2].trim() }))
        // A generated file's length changes with every build, so it is written as a dash.
        .filter((row) => /^\d+$/u.test(row.claimed));
    assert.ok(rows.length >= 4, 'the density table still carries line counts, saw ' + rows.length);
    const wrong = rows
        .map((row) => ({ ...row, actual: fs.readFileSync(path.join(ROOT, row.file), 'utf8').split('\n').length - 1 }))
        .filter((row) => Number(row.claimed) !== row.actual)
        .map((row) => row.file + ': says ' + row.claimed + ', wc -l gives ' + row.actual);
    assert.deepEqual(wrong, [], 'recount with wc -l: ' + wrong.join('; '));
});
