/**
 * Run the repository gates for the acceptance script, but only when the tree changed.
 *
 * The delivery gate runs `verify.ps1` at the end of every turn, so a 12-second suite cannot be
 * unconditional. It can still be real: the key below covers every source file this repository
 * ships or tests (path, size, mtime), so a changed tree runs the suite and an unchanged one is a
 * 0.2-second stat walk that says out loud it skipped.
 *
 * The stamp lives in native/target (git-ignored) and is only written after both gates pass, so a
 * failed run keeps the previous key and the next attempt runs again.
 *
 * Usage: node scripts/verify-suite.mjs [--force] [--quiet]
 * Exit: 0 gates passed or nothing changed, 1 a gate failed, 2 the key could not be computed.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Everything a gate result depends on: shipped code, scripts, and tests. */
const TREES = ["bin", "lib", "scripts", "test", "native"];
/** Build output and dependencies are not inputs; native/target holds the stamp itself. */
const SKIP = new Set(["node_modules", "target", ".git"]);
/**
 * Files outside those trees that still decide how the gates run. They were not part of the key
 * before 2026-12-28, so bumping a dependency or editing a script entry reused the previous
 * result -- which is exactly the moment a cached green is least trustworthy. An absent file is
 * not an input, so a repository without a lock file keeps the same key shape.
 */
const MANIFEST_FILES = ["package.json", "package-lock.json"];
/**
 * The receipt of the tree this suite last passed. It lives in the repository root, not under
 * native/target: a stamp is not build output, and every `cargo clean` or debugging build that
 * emptied target took the receipt with it -- turning this gate into a full 76 s run for a tree
 * nobody had touched. The root is outside TREES, so recording the receipt cannot change the
 * key it records.
 */
const STAMP = join(ROOT, ".verify-suite.stamp.json");
const FAILURE_LOG = join(ROOT, "native", "target", "test-failure.log");
/**
 * Suites whose assertions start real workers, or start a real child process and time it: under a
 * dozen parallel suites they can fail on a busy machine. Only these earn the sequential re-run;
 * anything else fails immediately.
 */
// bash-budget spawns bash and failed here once with EPERM and a 140 s timeout while the other
// suites were running; alone it passes in 7 ms. Spawning is the load-sensitive part.
/**
 * Suites that fail *under parallel load* rather than because of the code: they start real workers
 * and assert against tight timing budgets. Being listed buys a serial retry.
 *
 * The bar is real work, not merely a clock: `spawn-trace.test.mjs` records `spawnMs`/`waitMs`, but
 * asserts only that they are numbers and not negative, so a busy machine cannot move it. Keeping
 * such a file out is the point -- every added name lengthens every failing run (checked 2026-12-31).
 *
 * The names are checked against the tree, because a rename here would silently shrink the retry
 * set and turn a load-sensitive flake back into a red delivery gate.
 */
export const LOAD_SENSITIVE = new Set([
    "resident-burst.test.mjs",
    "resident-busy-real.test.mjs",
    "bash-budget.test.mjs",
]);

function walk(dir, out) {
    let names;
    try {
        names = readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const entry of names) {
        if (SKIP.has(entry.name))
            continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, out);
            continue;
        }
        if (!entry.isFile())
            continue;
        let stat;
        try {
            stat = statSync(full);
        }
        catch {
            continue;
        }
        // Keep the sub-millisecond part: an edit that preserves the byte length is only visible in the
            // timestamp, and flooring it makes two writes in one tick look like an untouched file.
            out.push(relative(ROOT, full).split("\\").join("/") + " " + String(stat.size) + " " + String(stat.mtimeMs));
    }
}

/** The key of the current tree: any edit, rename, add or delete changes it, and so does a different runtime. */
export function treeKey(root = ROOT, { nodeVersion = process.version } = {}) {
    const rows = [];
    for (const tree of TREES) {
        const dir = join(root, tree);
        if (existsSync(dir))
            walk(dir, rows);
    }
    // The same tests on a different runtime are not the same result.
    rows.push("runtime " + nodeVersion);
    for (const name of MANIFEST_FILES) {
        try {
            const stat = statSync(join(root, name));
            rows.push(name + " " + String(stat.size) + " " + String(stat.mtimeMs));
        }
        catch {
            // An absent manifest is not an input.
        }
    }
    rows.sort();
    const hash = createHash("sha256");
    hash.update(rows.join("\n"));
    return { key: hash.digest("hex"), files: rows.length };
}


/**
 * One rust gate verdict, with the cache self-heal.
 *
 * `--offline` also fails when this machine has no registry cache left: measured 2026-12-28, the
 * whole ~/.cargo/registry/cache directory was gone and `winapi` could not be resolved, so the gate
 * went red over a missing download rather than a broken tree. Fetch once and judge the tree again;
 * a real compile error still fails, and a machine with no network is no worse off.
 *
 * Split out from the gate so three cases can be judged without a real cargo: a missing cache, a
 * genuine compile error, and a fetch that fails.
 * @param run - (executable, args, options) => { status, stdout, stderr }
 */
export function rustGateVerdict(run, { cargo, cwd, log = () => { } }) {
    const checkOptions = { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", maxBuffer: 64 * 1024 * 1024 };
    const check = () => run(cargo, ["check", "--workspace", "--all-targets", "--offline"], checkOptions);
    const first = check();
    if (first.status === 0) return first;
    const said = String(first.stdout ?? "") + String(first.stderr ?? "");
    if (!/offline mode|no matching package named/iu.test(said)) return first;
    log("rust-tests: the offline registry cache is incomplete; fetching once before judging the tree");
    const fetched = run(cargo, ["fetch"], { cwd, stdio: "ignore" });
    if (fetched.status !== 0) return first;
    return check();
}

/**
 * Where the MSVC compiler and the Windows SDK import libraries live.
 *
 * `cargo check` compiles and runs every build script, so it links a host binary even though the
 * product is never linked. On a machine whose Visual Studio lives outside PATH, that fails with
 * LNK1181 and reads exactly like a broken tree. This finds the two pieces cargo needs and returns
 * nothing when they are absent, so the caller can skip instead of reporting a failure it cannot
 * attribute to the code.
 */
function msvcEnv() {
    if (process.platform !== "win32") return undefined;
    const msvcTools = [
        "E:\\VS\\BuildTools\\VC\\Tools\\MSVC",
        "C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC",
        "C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Tools\\MSVC",
        "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC",
    ];
    let msvcRoot;
    for (const tools of msvcTools) {
        if (!existsSync(tools)) continue;
        const versions = readdirSync(tools).sort();
        if (versions.length) { msvcRoot = join(tools, versions[versions.length - 1]); break; }
    }
    if (!msvcRoot) return undefined;
    // um and ucrt do not always ship in the same SDK version, so search every version for each.
    const sdkLibs = [
        "E:\\VS\\sdk-libs\\Windows Kits\\10\\Lib",
        "C:\\Program Files (x86)\\Windows Kits\\10\\Lib",
    ];
    const findLib = (tail) => {
        for (const base of sdkLibs) {
            if (!existsSync(base)) continue;
            for (const version of readdirSync(base).sort().reverse()) {
                const candidate = join(base, version, tail);
                if (existsSync(candidate)) return candidate;
            }
        }
        return undefined;
    };
    const um = findLib(join("um", "x64"));
    const ucrt = findLib(join("ucrt", "x64"));
    if (!um || !ucrt) return undefined;
    const bin = join(msvcRoot, "bin", "Hostx64", "x64");
    return {
        PATH: bin + ";" + (process.env.PATH ?? ""),
        LIB: [um, ucrt, join(msvcRoot, "lib", "x64")].join(";"),
        CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER: join(bin, "link.exe"),
    };
}
const DEFAULT_GATES = [
    { name: "suite", argv: (root) => [join(root, "scripts", "test-local.mjs")] },
    { name: "release", argv: (root) => [join(root, "bin", "check-release.mjs")] },
    {
        name: "rust-tests",
        // `cargo test` alone would need a linker and the MSVC environment; `check --all-targets`
        // type-checks every test target without linking, which is exactly the failure mode that sat
        // undetected for five days (a test file stopped compiling and no gate covered native/).
        run: (root) => {
            const cargo = process.platform === "win32" ? "cargo.exe" : "cargo";
            const probe = spawnSync(cargo, ["--version"], { stdio: "ignore" });
            if (probe.error || probe.status !== 0) {
                console.log("SKIP: cargo is not on PATH, the Rust test targets were not type-checked");
                return 0;
            }
            // A toolchain the gate cannot find is a SKIP, the same way a missing cargo is: the tree
            // is not proven broken by what this machine happens to have installed.
            const toolchain = msvcEnv();
            const result = rustGateVerdict(
                (exec, args, options) => spawnSync(exec, args, { ...options, env: { ...process.env, ...toolchain } }),
                { cargo, cwd: join(root, "native"), log: (line) => console.log(line) },
            );
            if (result.status !== 0) {
                const text = String(result.stdout ?? "") + String(result.stderr ?? "");
                if (!toolchain && /LNK\d+|link\.exe|linker/iu.test(text)) {
                    console.log("SKIP: the MSVC toolchain was not found, so the Rust targets were not type-checked");
                    return 0;
                }
                console.error("verify-suite: the rust-tests gate failed (exit " + String(result.status) + ")");
                console.error(text.split("\n").slice(-20).join("\n"));
            }
            if (result.status === 0)
                console.log("rust-tests: every test target type-checks (cargo check --all-targets)");
            return result.status ?? 1;
        },
    },
];

/** The gates need `packaging-surface` to run `npm pack`, which writes under `npm_config_cache` where the
 * host default is unwritable (EPERM); both come from native/target. The sandbox is emptied once per
 * process rather than once per call -- the mutant suite creates its own directories inside it, so a
 * second reset deletes files a running gate still needs. Not emptying it at all is how one machine
 * reached 33,706 entries. */
let emptied = false;
function gateEnv(root) {
    const sandbox = join(root, "native", "target", "gate-env");
    if (!emptied) { emptied = true; try { rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* another run still holds a file; a one-leftover sandbox is still usable */ } }
    mkdirSync(sandbox, { recursive: true });
    return {
        ...process.env,
        TEMP: sandbox,
        TMP: sandbox,
        npm_config_cache: join(sandbox, "npm-cache"),
        PATH: pathWithRealBash(),
    };
}

/**
 * Put a real MSYS bash first on PATH.
 *
 * The worker spawns `bash` by name, so the suite depends on the caller's PATH. Run from PowerShell
 * that name is the WSL launcher in WindowsApps, and four bash-driven tests return empty output —
 * which is how the acceptance gate failed the first time it ran the suite. A machine with Git Bash
 * installed gets its own bin directories, so the gate measures the tests instead of the caller.
 */
/** The bin directory a bash candidate names: a directory, or a path ending in bash.exe itself. */
export function bashCandidateDir(entry) {
    if (typeof entry !== "string" || entry === "")
        return undefined;
    if (existsSync(join(entry, "bash.exe")))
        return entry;
    return /[/\\]bash\.exe$/iu.test(entry) && existsSync(entry) ? dirname(entry) : undefined;
}
function pathWithRealBash(env = process.env) {
    const current = typeof env.PATH === "string" ? env.PATH : "";
    const parts = current.split(";").filter((entry) => entry !== "");
    const candidates = [env.DSH_OPS_TEST_BASH, "C:\\Program Files\\Git\\usr\\bin", "C:\\Program Files\\Git\\bin"]
        .map(bashCandidateDir)
        .filter((entry) => entry !== undefined && !parts.includes(entry));
    if (candidates.length === 0)
        return current;
    return [...candidates, ...parts].join(";");
}

/** Both gates, in order, with their output on the terminal. */
function runGates(quiet, root = ROOT, gates = DEFAULT_GATES) {
    return runGatesWith({}, quiet, root, gates);
}

/** The same, with per-run environment overrides (the sequential retry uses it). */
function runGatesWith(extraEnv, quiet, root = ROOT, gates = DEFAULT_GATES) {
    for (const gate of gates) {
        // A gate may bring its own run function; tests use that instead of spawning the real suite.
        let status;
        let captured = "";
        if (typeof gate.run === "function") {
            status = gate.run(root);
        }
        else {
            // Keep the whole result: with --quiet the failure tail is the only thing an operator sees,
            // and reaching for a variable that no longer exists turned that into a stack trace.
            const result = spawnSync(process.execPath, gate.argv(root), {
                cwd: root,
                stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
                encoding: "utf8",
                maxBuffer: 256 * 1024 * 1024,
                env: { ...gateEnv(root), ...extraEnv },
            });
            status = result.status ?? 1;
            captured = typeof result.stdout === "string" ? result.stdout + (typeof result.stderr === "string" ? result.stderr : "") : "";
        }
        if (status === 0)
            continue;
        console.error("verify-suite: the " + gate.name + " gate failed (exit " + String(status) + ")");
        if (quiet && captured !== "")
            console.error(captured.split("\n").slice(-20).join("\n"));
        return gate.name;
    }
    return undefined;
}

/**
 * The gates passed, so the answer is 0; what broke is the caching, and the cost lands on every
 * later run. Two ways to get this wrong: report a red gate that did not happen, or fail silently.
 * The message is therefore part of the contract, and a test asserts it.
 */
function stampUnwritable(error) {
    console.error("verify-suite: the stamp could not be written (" + String(error?.message ?? error) + "); every later run will repeat the suite at full cost");
    return 0;
}

/**
 * What the stamp records. `recovered` marks a green that only arrived after the parallel run
 * disagreed with the serial one: the gate passed, but the tree is load-sensitive, and that fact
 * used to be printed to a stream every caller discards on success (2026-12-28).
 */
export function stampRecord(computed, recovered) {
    return { key: computed.key, files: computed.files, at: new Date().toISOString(), recovered: recovered === true };
}

export function main(argv = process.argv.slice(2), options = {}) {
    const force = argv.includes("--force");
    const quiet = argv.includes("--quiet");
    const stampFile = options.stampFile ?? STAMP;
    let computed;
    try {
        computed = treeKey(options.root ?? ROOT);
    }
    catch (error) {
        console.error("verify-suite: the tree key could not be computed: " + String(error?.message ?? error));
        return 2;
    }
    const previous = readStampFrom(stampFile);
    if (!force && previous?.key === computed.key) {
        console.log("suite: unchanged since the last green run (" + computed.key.slice(0, 8) + ", " + String(computed.files) + " files)");
        return 0;
    }
    console.log("suite: " + (previous === undefined ? "no stamp yet" : "the tree changed") + ", running " + String((options.gates ?? DEFAULT_GATES).length) + " gates");
    const root = options.root ?? ROOT;
    const gates = options.gates ?? DEFAULT_GATES;
    let failed = runGates(quiet, root, gates);
    let recovered = false;
    if (shouldRetrySerially(failed, readFailureLog(), gates === DEFAULT_GATES)) {
        // A suite that fails while a dozen others run beside it is measuring the load, not the code:
        // the timing assertions here start real workers. Re-run one suite at a time to tell the two
        // apart, and say so instead of quietly passing or failing on a coin flip.
        console.error("verify-suite: the suite gate failed under parallel load; re-running the load-sensitive suites alone");
        const retried = retryLoadSensitive(quiet, root);
        if (retried === 0) {
            failed = undefined;
            recovered = true;
            console.error("verify-suite: WARNING the parallel run disagreed with the serial one; these suites time real workers and are load-sensitive");
        }
    }
    if (failed !== undefined)
        return 1;
    try {
        mkdirSync(dirname(stampFile), { recursive: true });
        writeFileSync(stampFile, JSON.stringify(stampRecord(computed, recovered), null, 2) + "\n");
    }
    catch (error) {
        return stampUnwritable(error);
    }
    console.log("suite: all " + String(gates.length) + " gates passed; the stamp records " + computed.key.slice(0, 8) + (recovered ? " (after a serial retry)" : ""));
    return 0;
}

/**
 * Whether a red gate may be a load artefact rather than a verdict.
 *
 * Only the suite gate can be: it is the one that starts real workers, and the retry only re-runs
 * the load-sensitive suites. Gate identity therefore has to be part of the question -- without it,
 * a stale `test-failure.log` (written the last time the suite went red, and never deleted on a
 * green run) could let a passing re-run of those suites clear a failure from the release gate and
 * write a green stamp over it (2026-12-28).
 */
export function shouldRetrySerially(failedGate, logText, isDefaultGates = false) {
    if (isDefaultGates !== true) return false;
    if (failedGate !== 'suite') return false;
    return loadSensitiveOnly(logText);
}

/** Re-run just the suites that time workers, one at a time; they are the only ones the retry covers. */
function retryLoadSensitive(quiet, root) {
    const files = [...LOAD_SENSITIVE].map((name) => join(root, "test", "local", name)).filter((file) => existsSync(file));
    if (files.length === 0)
        return 1;
    return spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...files], {
        cwd: root,
        stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        env: gateEnv(root),
    }).status ?? 1;
}

/** The failing run's log, or undefined when the run did not leave one. */
function readFailureLog() {
    try {
        return readFileSync(FAILURE_LOG, "utf8");
    }
    catch {
        return undefined;
    }
}

/**
 * Did only the load-sensitive suites fail? A missing log means "cannot tell", which is a no.
 * Takes the text rather than the path so the test can ask the question without a real run.
 */
/**
 * The suites a failing run's log names. Exported so a test can feed it what node actually prints:
 * a hand-written sample would keep passing after a node release changed the shape, and the retry
 * would then stop working without a single red.
 */
export function failingSuites(text) {
    const files = new Set();
    for (const match of String(text).matchAll(/test at \S*?([A-Za-z0-9._-]+\.test\.mjs)/g))
        files.add(match[1]);
    return files;
}

export function loadSensitiveOnly(text) {
    if (text === undefined)
        return false;
    const files = failingSuites(text);
    if (files.size === 0)
        return false;
    for (const name of files)
        if (!LOAD_SENSITIVE.has(name))
            return false;
    return true;
}

function readStampFrom(file) {
    try {
        const value = JSON.parse(readFileSync(file, "utf8"));
        return typeof value?.key === "string" ? value : undefined;
    }
    catch {
        return undefined;
    }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)))
    process.exit(main());
