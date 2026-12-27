/**
 * Run the native test suite on a Windows machine without asking the operator to remember vcvars.
 *
 * `cargo test` needs the MSVC linker and, on this machine, two halves of a broken Windows SDK:
 * 10.0.22621.0 ships ucrt\x64 and no um\x64, 10.0.26100.0 ships the reverse. It also needs a
 * writable TEMP -- the default one answers EPERM here, which is what made five ops-results cases
 * look like a privilege requirement for months. Both are checked and reported by name instead of
 * failing as "linker not found".
 *
 * Off Windows, or without cargo, this exits 0 with a SKIP line: the delivery gate stays honest
 * and CI remains the authority. Extra arguments go straight to cargo, so `-p ops-results` works.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NATIVE = path.join(ROOT, "native");
const passthrough = process.argv.slice(2);

function bail(reason) {
    console.error("test-native-local: " + reason);
    process.exit(1);
}

if (process.platform !== "win32") {
    console.log("SKIP: the native suite is run from CI on this platform; this script is Windows-only");
    process.exit(0);
}
const probe = spawnSync("cargo.exe", ["--version"], { stdio: "ignore" });
if (probe.error || probe.status !== 0) {
    console.log("SKIP: cargo is not on PATH, the native suite was not run");
    process.exit(0);
}

/** vcvars64.bat: an explicit override first, then the two layouts this project is built on. */
const VCVARS = [
    process.env.DSH_VCVARS64,
    "E:\\VS\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat",
    "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat",
].filter(Boolean);

/** A writable TEMP is a precondition, not a nicety: cargo and the tests both write there. */
function writableTemp() {
    const candidates = [
        path.join(ROOT, ".scratch", "cargo-temp"),
        path.join(tmpdir(), "dsh-ops-cargo-temp"),
    ];
    for (const dir of candidates) {
        try {
            mkdirSync(dir, { recursive: true });
            const probeDir = mkdtempSync(path.join(dir, "probe-"));
            rmSync(probeDir, { recursive: true, force: true });
            return dir;
        }
        catch {
            continue;
        }
    }
    return undefined;
}

/** Which SDK version carries a usable x64 lib directory, per library family. */
function sdkLibrary(version, family) {
    return path.join("Lib", version, family, "x64");
}

const sdkRoots = [
    process.env.DSH_WINDOWS_SDK,
    "E:\\VS\\sdk-libs\\Windows Kits\\10",
    "C:\\Program Files (x86)\\Windows Kits\\10",
].filter(Boolean);

process.chdir(NATIVE);
const temp = writableTemp();
const vcvars = VCVARS.find((candidate) => existsSync(candidate));
const sdkRoot = sdkRoots.find((candidate) => existsSync(path.join(candidate, "Lib")));
if (!vcvars) bail("no vcvars64.bat found; set DSH_VCVARS64 to the Visual Studio one");
if (!sdkRoot) bail("no Windows Kits 10 library root found; set DSH_WINDOWS_SDK to it");
if (!temp) bail("no writable TEMP could be created under .scratch or the system temp directory");

/**
 * The two SDK halves, discovered rather than hard-coded: the newest version that provides
 * ucrt\x64 and the newest that provides um\x64. One version may supply both.
 */
const versions = ["10.0.26100.0", "10.0.22621.0"].filter((version) => existsSync(path.join(sdkRoot, "Lib", version)));
const ucrt = versions.map((v) => sdkLibrary(v, "ucrt")).find((rel) => existsSync(path.join(sdkRoot, rel)));
const um = versions.map((v) => sdkLibrary(v, "um")).find((rel) => existsSync(path.join(sdkRoot, rel)));
const includeRoot = path.join(sdkRoot, "Include");
const includeVersion = versions.find((v) => existsSync(path.join(includeRoot, v, "ucrt")));
if (!ucrt || !um || !includeVersion) bail("the SDK at " + sdkRoot + " has no ucrt\x64 and um\x64 to combine");

const batch = [
    "@echo off",
    'call "' + vcvars + '" >nul 2>&1',
    'set "LIB=%LIB%;' + [ucrt, um].map((rel) => path.join(sdkRoot, rel)).join(";") + '"',
    'set "INCLUDE=%INCLUDE%;' + ["ucrt", "um", "shared"].map((family) => path.join(includeRoot, includeVersion, family)).join(";") + '"',
    'set TEMP=' + temp,
    'set TMP=%TEMP%',
    'cd /d "' + NATIVE + '"',
    // --workspace and -p contradict each other: a caller that named packages gets those only.
    "cargo test --no-fail-fast " + (passthrough.some((arg) => arg === "-p" || arg === "--package" || arg.startsWith("--package=")) ? "" : "--workspace ") + passthrough.join(" "),
].join("\r\n");

const batchFile = path.join(temp, "cargo-test.bat");
writeFileSync(batchFile, batch + "\r\n");
console.log("native: vcvars   " + vcvars);
console.log("native: sdk lib  " + ucrt + " + " + um);
console.log("native: temp     " + temp);
const run = spawnSync("cmd.exe", ["/d", "/s", "/c", batchFile], { stdio: "inherit", cwd: NATIVE });
rmSync(batchFile, { force: true });
process.exit(run.status ?? 1);
