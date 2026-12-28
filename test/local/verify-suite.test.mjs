// The delivery gate runs this script at the end of every turn, so both halves matter: an unchanged
// tree must skip cheaply, and a changed or failing tree must never look green.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { LOAD_SENSITIVE, bashCandidateDir, failingSuites, loadSensitiveOnly, main, rustGateVerdict, shouldRetrySerially, stampRecord, treeKey } from "../../scripts/verify-suite.mjs";

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "ops-verify-suite-"));
    mkdirSync(join(root, "lib"), { recursive: true });
    mkdirSync(join(root, "test"), { recursive: true });
    writeFileSync(join(root, "lib", "a.js"), "export const a = 1;\n");
    return { root, stampFile: join(root, "gate", "stamp.json") };
}

/** Run main quietly: the script prints a line per decision, and a test prints its own failures. */
function quietly(fn) {
    const original = console.log;
    console.log = () => { };
    try {
        return fn();
    }
    finally {
        console.log = original;
    }
}

const passing = (calls, name) => ({ name, run: () => { calls.push(name); return 0; } });
const failing = (calls, name) => ({ name, run: () => { calls.push(name); return 1; } });

// The stamp keyed on bin/lib/scripts/test/native alone, so bumping a dependency or editing a
// script entry reused the previous result -- and a cached green at exactly that moment is the one
// nobody questions (2026-12-28).
test("a changed manifest is a changed tree, and so is a different runtime", () => {
    const { root } = fixture();
    try {
        rmSync(join(root, "package.json"), { force: true });
        rmSync(join(root, "package-lock.json"), { force: true });
        const before = treeKey(root).key;
        const manifest = join(root, "package.json");
        writeFileSync(manifest, JSON.stringify({ name: "probe", version: "1.0.0" }));
        utimesSync(manifest, new Date(Date.now() + 2000), new Date(Date.now() + 2000));
        const withManifest = treeKey(root).key;
        assert.notEqual(withManifest, before, "a dependency manifest is part of the key");
        writeFileSync(manifest, JSON.stringify({ name: "probe", version: "2.0.0" }));
        utimesSync(manifest, new Date(Date.now() + 4000), new Date(Date.now() + 4000));
        assert.notEqual(treeKey(root).key, withManifest, "editing the manifest changes the key");
        assert.notEqual(
            treeKey(root, { nodeVersion: "v0.0.0" }).key,
            treeKey(root).key,
            "the same tests on a different runtime are not the same result",
        );
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("the tree key follows content, additions and removals", () => {
    const { root } = fixture();
    try {
        const first = treeKey(root).key;
        assert.equal(treeKey(root).key, first, "the same tree gives the same key");
        writeFileSync(join(root, "lib", "a.js"), "export const a = 2;\n");
        // The edit keeps the byte length, so the key can only move on the timestamp. Pin it
        // forward instead of trusting the clock: two writes inside one tick would otherwise
        // look like an untouched file, which is exactly how this failed on a fast runner.
        const later = new Date(Date.now() + 2000);
        utimesSync(join(root, "lib", "a.js"), later, later);
        const edited = treeKey(root).key;
        assert.notEqual(edited, first, "an edit changes the key");
        writeFileSync(join(root, "lib", "b.js"), "export const b = 1;\n");
        const added = treeKey(root).key;
        assert.notEqual(added, edited, "a new file changes the key");
        rmSync(join(root, "lib", "b.js"));
        assert.equal(treeKey(root).key, edited, "removing it restores the earlier key");
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("an unchanged tree skips both gates", () => {
    const { root, stampFile } = fixture();
    try {
        const calls = [];
        const first = quietly(() => main([], { root, stampFile, gates: [passing(calls, "suite"), passing(calls, "release")] }));
        assert.equal(first, 0);
        assert.deepEqual(calls, ["suite", "release"], "the first run has no stamp, so it runs both");
        const again = [];
        const second = quietly(() => main([], { root, stampFile, gates: [passing(again, "suite"), passing(again, "release")] }));
        assert.equal(second, 0);
        assert.deepEqual(again, [], "a matching stamp must not run a gate");
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("--force runs the gates even when the stamp matches", () => {
    const { root, stampFile } = fixture();
    try {
        const calls = [];
        quietly(() => main([], { root, stampFile, gates: [passing(calls, "suite"), passing(calls, "release")] }));
        const forced = [];
        const code = quietly(() => main(["--force"], { root, stampFile, gates: [passing(forced, "suite"), passing(forced, "release")] }));
        assert.equal(code, 0);
        assert.deepEqual(forced, ["suite", "release"]);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("a failing gate exits 1 and leaves the stamp alone", () => {
    const { root, stampFile } = fixture();
    try {
        const calls = [];
        quietly(() => main([], { root, stampFile, gates: [passing(calls, "suite"), passing(calls, "release")] }));
        const good = JSON.parse(readFileSync(stampFile, "utf8")).key;
        writeFileSync(join(root, "lib", "a.js"), "export const a = 3;\n");
        // Same byte length as the fixture, so the key can only move on the timestamp. Pin it
        // forward rather than trusting the clock: on a fast runner both writes land in one
        // tick, the key does not move, the gates are skipped and this test reads 0.
        const later = new Date(Date.now() + 2000);
        utimesSync(join(root, "lib", "a.js"), later, later);
        const failingRun = [];
        const code = quietly(() => main([], { root, stampFile, gates: [failing(failingRun, "suite"), passing(failingRun, "release")] }));
        assert.equal(code, 1);
        assert.deepEqual(failingRun, ["suite"], "the release gate must not run after a failed suite");
        assert.equal(JSON.parse(readFileSync(stampFile, "utf8")).key, good, "a failed run keeps the previous stamp");
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

// The delivery gate always runs with --quiet, and its failure tail is the only thing an operator
// sees. That path used to reference a variable the refactor had removed, so a failing gate became a
// stack trace instead of "the suite gate failed" plus the last lines of output.
test('a failing gate under --quiet reports instead of throwing', () => {
    const { root, stampFile } = fixture();
    const errors = [];
    const lines = [];
    const originalError = console.error;
    const originalLog = console.log;
    console.error = (line) => errors.push(String(line));
    console.log = (line) => lines.push(String(line));
    try {
        const spawnsAndFails = { name: "suite", argv: () => ["-e", "process.exit(3)"] };
        const code = main(["--quiet"], { root, stampFile, gates: [spawnsAndFails, passing([], "release")] });
        assert.equal(code, 1);
        assert.equal(errors.some((line) => /suite gate failed \(exit 3\)/.test(line)), true, errors.join(" | "));
        assert.equal(errors.some((line) => /ReferenceError/.test(line)), false);
        assert.equal(lines.some((line) => /no stamp yet/.test(line)), true);
    }
    finally {
        console.error = originalError;
        console.log = originalLog;
        rmSync(root, { recursive: true, force: true });
    }
});

// DSH_OPS_TEST_BASH is a bash.exe path everywhere else it is read (lib/shells/pinned.js asks for a
// verified bin/bash.exe, the persistent-shell tests spawn it), but the suite needs a directory on
// PATH. A value shaped like an executable used to fail the directory test and skip the prepend in
// silence; accepting both shapes is what keeps one variable from meaning two things.
// The gates passed, so the gate answer is 0; what broke is the caching, and the cost lands on every
// later run. Two ways to get this wrong: report a red gate that did not happen, or fail silently.
test('a stamp that cannot be written still reports the green gates, and says what it costs', () => {
    const { root } = fixture();
    const stampFile = join(root, 'not-a-file');
    mkdirSync(stampFile, { recursive: true });
    const lines = [];
    const original = console.error;
    console.error = (line) => { lines.push(String(line)); };
    let status;
    try {
        status = quietly(() => main([], { root, stampFile, gates: [passing([], 'suite')] }));
    }
    finally { console.error = original; }
    assert.equal(status, 0, 'the gates passed, so a caching problem must not read as a red gate');
    assert.equal(lines.some((line) => line.includes('every later run will repeat the suite at full cost')), true, lines.join(' | '));
});

// The delivery gate throws away the suite's output when it passes, so a WARNING printed on a green
// run is invisible. The stamp is the one place a "this green took a serial retry" fact survives.
test('a green that only arrived after a serial retry is recorded as such', () => {
    const computed = { key: 'a'.repeat(64), files: 7 };
    const recovered = stampRecord(computed, true);
    assert.equal(recovered.recovered, true, 'the retry is part of what the stamp records');
    assert.equal(recovered.key, computed.key);
    assert.equal(stampRecord(computed, false).recovered, false);
    assert.equal(stampRecord(computed, undefined).recovered, false, 'an absent flag is the ordinary pass, not a retry');
});

// A name in the retry set that no longer exists shrank it silently: retryLoadSensitive filters by
// existsSync, so a rename turns a load-sensitive flake back into a red delivery gate.
test('every suite named for the serial retry still exists', () => {
    const root = join(import.meta.dirname, '..', '..');
    const missing = [...LOAD_SENSITIVE].filter((name) => existsSync(join(root, 'test', 'local', name)) === false);
    assert.deepEqual(missing, [], 'a renamed suite must be renamed here too');
    assert.ok(LOAD_SENSITIVE.size > 0, 'an empty retry set means the retry never runs');
});

// The retry reads suite names out of a log node writes. A hand-written sample keeps passing after
// node changes the shape, and the retry then stops working without a single red; this asks node.
test('the retry reads the suite names node actually prints', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ops-failing-log-'));
    const file = join(dir, 'zz-probe-fail.test.mjs');
    writeFileSync(file, "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('fails on purpose', () => { assert.equal(1, 2, 'probe'); });\n");
    try {
        // A nested `node --test` inherits the runner's own context, and then behaves like a child
        // executor instead of a run (measured 2026-12-28: exit 0 with no failure line at all).
        const env = { ...process.env };
        delete env.NODE_TEST_CONTEXT;
        delete env.NODE_OPTIONS;
        const run = spawnSync(process.execPath, ['--test', file], { encoding: 'utf8', env });
        const text = String(run.stdout ?? '') + String(run.stderr ?? '');
        assert.equal(run.status, 1, 'the probe has to fail, or there is no log to read: status=' + String(run.status) + ' error=' + String(run.error?.code ?? 'none'));
        const names = [...failingSuites(text)];
        assert.ok(names.includes('zz-probe-fail.test.mjs'), 'a log the retry cannot read means the retry never runs: saw ' + JSON.stringify(names));
        assert.equal(loadSensitiveOnly(text), false, 'an unlisted suite is not load, so the retry is refused');
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a bash candidate may name the bin directory or bash.exe itself', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ops-bash-candidate-'));
    writeFileSync(join(dir, 'bash.exe'), '');
    assert.equal(bashCandidateDir(dir), dir);
    assert.equal(bashCandidateDir(join(dir, 'bash.exe')), dir);
    assert.equal(bashCandidateDir(join(dir, 'other.exe')), undefined);
    assert.equal(bashCandidateDir(''), undefined);
    assert.equal(bashCandidateDir(undefined), undefined);
    rmSync(dir, { recursive: true, force: true });
});

// The retry covers a fixed list of names. It held only the two timing suites, so a load-induced
// EPERM in a suite that spawns bash turned the delivery gate red with nothing to fall back on.
// The retry re-runs only the load-sensitive suites. If gate identity is left out of the question, a
// stale test-failure.log (written the last time the suite went red, never deleted on a green run)
// lets that passing re-run clear a failure from the release gate, and the stamp then records a
// green over it. Measured 2026-12-28: the condition only asked whether some gate had failed.
test('a red release gate is never reopened by a serial retry', () => {
    const loadLog = 'test at test/local/resident-burst.test.mjs:9:3\n--- stderr ---\n';
    assert.equal(shouldRetrySerially('release', loadLog, true), false, 'release does not race with workers');
    assert.equal(shouldRetrySerially('rust-tests', loadLog, true), false);
    assert.equal(shouldRetrySerially('suite', loadLog, true), true, 'the suite gate is the one that races');
    assert.equal(shouldRetrySerially('suite', 'an ordinary assertion failure', true), false);
    assert.equal(shouldRetrySerially('suite', loadLog, false), false, 'an injected gate list is not the real one');
    assert.equal(shouldRetrySerially(undefined, loadLog, true), false);
});

test("the retry covers the suite that spawns bash, not only the two that time workers", () => {
    assert.equal(loadSensitiveOnly("test at test/local/bash-budget.test.mjs:12:1\n"), true,
        "bash-budget starts a real bash child: under a dozen parallel suites it failed here with EPERM");
    assert.equal(loadSensitiveOnly("test at test/local/resident-burst.test.mjs:9:3\n"), true);
    assert.equal(loadSensitiveOnly("test at test/local/resident-busy-real.test.mjs:7:1\n"), true);
});

test("one unrelated failure is not load, so the retry is refused", () => {
    const log = "test at test/local/bash-budget.test.mjs:12:1\ntest at test/local/arch-contract.test.mjs:4:2\n";
    assert.equal(loadSensitiveOnly(log), false);
});

test("a missing or unreadable log means cannot tell, which is a no", () => {
    assert.equal(loadSensitiveOnly(undefined), false);
    assert.equal(loadSensitiveOnly(""), false);
    assert.equal(loadSensitiveOnly("nothing failed here\n"), false);
});
// The rust gate carried a fix with no guard: a missing --offline cache and a genuine compile error
// both exit non-zero, and only the first is worth fetching for. These three pin which is which.
const rustRun = (calls, responses) => (exec, args) => {
    calls.push(args.join(" "));
    const next = responses.shift() ?? { status: 0 };
    return { status: next.status, stdout: next.stdout ?? "", stderr: next.stderr ?? "" };
};
const firstWord = (call) => call.split(" ")[0];

test("a missing offline cache is fetched once, then the tree is judged again", () => {
    const calls = [];
    const run = rustRun(calls, [
        { status: 101, stderr: "error: no matching package named `winapi` found" },
        { status: 0 },
        { status: 0 },
    ]);
    const verdict = rustGateVerdict(run, { cargo: "cargo", cwd: "/repo/native" });
    assert.equal(verdict.status, 0, "the tree is judged after the download, not before it");
    assert.deepEqual(calls.map(firstWord), ["check", "fetch", "check"]);
});

test("a real compile error is not a cache problem, so nothing is fetched", () => {
    const calls = [];
    const run = rustRun(calls, [{ status: 101, stderr: "error[E0425]: cannot find value `x`" }]);
    const verdict = rustGateVerdict(run, { cargo: "cargo", cwd: "/repo/native" });
    assert.equal(verdict.status, 101);
    assert.deepEqual(calls.map(firstWord), ["check"], "fetching would hide it behind a download");
});

test("a fetch that fails leaves the original verdict standing", () => {
    const calls = [];
    const run = rustRun(calls, [
        { status: 101, stderr: "error: no matching package named `winapi` found" },
        { status: 1 },
    ]);
    const verdict = rustGateVerdict(run, { cargo: "cargo", cwd: "/repo/native" });
    assert.equal(verdict.status, 101, "no network means the original failure, not a pass");
    assert.deepEqual(calls.map(firstWord), ["check", "fetch"]);
});

