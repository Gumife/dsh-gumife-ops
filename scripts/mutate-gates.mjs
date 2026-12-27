#!/usr/bin/env node
/** Mutation check for the gates this repository relies on.
 *
 * A gate that never fails is decoration. Each entry breaks one thing on purpose, runs the gate
 * that is supposed to catch it, and demands a non-zero result; the file is restored in a finally
 * block and its sha256 is compared with the original. The tree must be clean before and after.
 *
 * Usage: node scripts/mutate-gates.mjs [--list] [--only <id>]
 * Exit: 0 every mutation was caught, 1 at least one survived, 2 the harness could not run
 * (dirty tree, missing anchor, failed restore).
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { countAnchor, replaceAnchor } from './anchor-match.mjs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKUP_DIR = path.join(ROOT, 'native', 'target', 'mutate-backup-' + process.pid + '-' + Date.now());
const TMP = path.join(ROOT, 'native', 'target', 'mutate-tmp');
// The runner spawns `node --test` itself, so it needs the private home the suite harness gives its
// own children: measured 2026-12-17, a mutation pass wrote 16 fake-worker records into the
// operator's spawn trace.
const TEST_HOME = mkdtempSync(path.join(tmpdir(), 'dsh-ops-mutate-home-'));

/** Each entry: one deliberate break, and the gate that has to notice it. */
export const MUTATIONS = [
    {
        id: 'error-notice-dangling-fact',
        what: 'an error notice appends an empty fact list and ends with a dangling separator',
        file: 'lib/projections/native/render.js',
        find: "retry=${advice.retry}${observed ? `; ${observed}` : ''}.",
        replace: 'retry=${advice.retry}; ${observed}.',
        command: ['--test', 'test/local/error-notice-shape.test.mjs'],
        gate: 'an error with no phase and no reason ends the notice cleanly',
    },
    {
        id: 'import-resolution',
        what: 'a module imports a path that does not exist',
        file: 'lib/execution/files.js',
        find: "from './boundary.js'",
        replace: "from './boundary-gone.js'",
        command: ['--test', 'test/local/import-resolution.test.mjs'],
        gate: 'every relative import and require resolves',
    },
    {
        id: 'type-drift',
        what: 'a .d.ts declares a value the module does not export',
        file: 'lib/execution/files.d.ts',
        append: 'export declare const __staleProbe: number;\n',
        command: ['bin/check-types.mjs'],
        gate: 'Types agree with the runtime',
    },
    {
        id: 'tool-contracts',
        what: 'the generated contract document drifts from the catalogue',
        file: 'docs/tool-contracts.md',
        find: '| `grep` | file | resident | 否 |',
        replace: '| `grep` | file | resident | 是 |',
        command: ['bin/gen-tool-contracts.mjs', '--check'],
        gate: 'docs/tool-contracts.md matches the catalogue',
    },
    {
        id: 'golden-worker',
        what: 'a worker frame result changes shape',
        file: 'test/fixtures/golden/stat-file.json',
        find: '"lineCount": 3',
        replace: '"lineCount": 4',
        command: ['--test', 'test/local/golden-surfaces.test.mjs'],
        gate: 'golden samples match the worker surface',
        skipOn: "process.platform !== 'win32'",
    },
    {
        id: 'resident-null-snapshot-throws',
        what: 'a resident snapshot that is not an object is read as one again',
        file: 'lib/cli/resident.js',
        find: 'const channels = snapshot?.channels;',
        replace: 'const channels = snapshot.channels;',
        command: ['--test', 'test/local/state-shape-invariants.test.mjs'],
        gate: 'a resident snapshot of any JSON shape renders a report, not a stack trace',
    },
    {
        id: 'resident-channels-trusted',
        what: 'the resident report iterates a channels field that is not a map again',
        file: 'lib/cli/resident.js',
        find: "const mapped = channels !== null && typeof channels === 'object' && !Array.isArray(channels);",
        replace: 'const mapped = true;',
        command: ['--test', 'test/local/resident-cli.test.mjs'],
        gate: 'a channels field that is not a map names no channels',
    },
    {
        id: 'resident-frames-default-zero',
        what: 'a missing counter is rendered as zero again',
        file: 'lib/cli/shape.js',
        find: "return Number.isFinite(value) ? String(value) : 'unknown';",
        replace: 'return String(value ?? 0);',
        command: ['--test', 'test/local/resident-cli.test.mjs'],
        gate: 'a counter that is not a number is unknown, not zero',
    },
    {
        id: 'smoke-steps-not-a-list',
        what: 'the smoke renderer trusts a non-list steps field again',
        file: 'lib/cli/smoke.js',
        find: 'if (!Array.isArray(record.steps))',
        replace: 'if (false)',
        command: ['--test', 'test/local/smoke-cli.test.mjs'],
        gate: 'a record whose steps is not a list is reported instead of crashing',
    },
    {
        id: 'help-flag-rejected',
        what: 'the usage block is unreachable through --help again',
        file: 'bin/dsh-ops.mjs',
        find: "argument === '--help' || argument === '-h'",
        replace: "argument === '--help-disabled' || argument === '-h-disabled'",
        command: ['--test', 'test/local/cli-help.test.mjs'],
        gate: '--help prints the usage block and succeeds',
    },
    {
        id: 'spill-measures-characters',
        what: 'the spill budget counts UTF-16 characters again, so a CJK receipt stays inline',
        file: 'lib/execution/spill.js',
        find: 'return tokens > SPILL_THRESHOLD_TOKENS;',
        replace: 'return JSON.stringify(value).length > SPILL_THRESHOLD_CHARS;',
        command: ['--test', 'test/local/read-spill.test.mjs'],
        gate: 'a non-ASCII receipt is measured as tokens, not as characters',
    },
    {
        id: 'terminate-without-escalation',
        what: 'a process that ignores terminate is recorded but never killed',
        file: 'lib/execution/host-smoke.js',
        find: '            if (typeof handle.kill === \"function\") {',
        replace: '            if (false) {',
        command: ['--test', 'test/local/host-smoke.test.mjs'],
        gate: 'that is recorded',
    },
    {
        id: 'move-cross-volume-allowed',
        what: 'a cross-volume move reaches the native layer and answers with a bare errno',
        file: 'lib/execution/files.js',
        find: '    if (from.toLowerCase() === to.toLowerCase())',
        replace: '    if (true)',
        command: ['--test', 'test/local/move-cross-volume.test.mjs'],
        gate: 'two volumes name both roots',
    },
    {
        id: 'rm-empty-operand-allowed',
        what: 'an rm call with an empty operand reaches the shell',
        file: 'lib/shells/tool.js',
        find: "    if (typeof command !== 'string' || command === '')",
        replace: '    if (true)',
        command: ['--test', 'test/local/rm-empty-operand.test.mjs'],
        gate: 'empty operand is refused',
    },
    {
        id: 'resident-stale-hidden',
        what: 'a snapshot from a dead host is rendered as current',
        file: 'lib/cli/resident.js',
        find: '    if (options.stale === true)',
        replace: '    if (false)',
        command: ['--test', 'test/local/resident-stale-snapshot.test.mjs'],
        gate: 'marked stale',
    },
    {
        id: 'cargo-falls-back-silently',
        what: 'an explicit DSH_OPS_CARGO that is missing falls through to another toolchain',
        file: 'lib/rust.js',
        find: "            tried.push(`${candidate.source}: ${candidate.file} (missing)`);\n            // An explicitly chosen toolchain that is not there is the operator's error, not an\n            // invitation to build with whatever cargo happens to exist next on the list: this\n            // module exists to report the exact toolchain that produced the binary.\n            if (candidate.source === CARGO_ENV)",
        replace: "            tried.push(`${candidate.source}: ${candidate.file} (missing)`);\n            if (false)",
        command: ['--test', 'test/local/rust-discovery.test.mjs'],
        gate: 'fails instead of falling back',
    },
    {
        id: 'digest-weakmap-key',
        what: 'the digest keys its prepared answers in a WeakMap',
        file: 'lib/shells/json-digest.js',
        find: '    const prepared = new Map();',
        replace: '    const prepared = new WeakMap();',
        command: ['--test', 'test/local/json-digest.test.mjs'],
        gate: 'whatever the token is',
    },
    {
        id: 'spill-report-ignores-json',
        what: 'the spill report prints prose when --json was asked for',
        file: 'lib/cli/bash-runtime.js',
        find: '    if (options.json === true) {',
        replace: '    if (false) {',
        command: ['--test', 'test/local/spill-report-cli.test.mjs'],
        gate: 'degraded, not as an empty ledger',
    },
    {
        id: 'prepare-throws-sync',
        what: 'a missing workspace root escapes as a synchronous throw',
        file: 'lib/workspace-preparation.js',
        find: '        return Promise.reject(new Error(`the workspace root ${policy.workspaceRoot} cannot be resolved (${code}); no ACL preparation was attempted`));',
        replace: '        throw new Error(`the workspace root ${policy.workspaceRoot} cannot be resolved (${code}); no ACL preparation was attempted`);',
        command: ['--test', 'test/local/workspace-preparation.test.mjs'],
        gate: 'rejects instead of throwing',
    },
    {
        id: 'ledger-trusts-relative-path',
        what: 'the ledger records a path that is not absolute',
        file: 'lib/shells/spill-ledger.js',
        find: "if (typeof input.path !== 'string' || input.path === '' || !path.isAbsolute(input.path))",
        replace: "if (typeof input.path !== 'string' || input.path === '')",
        command: ['--test', 'test/local/spill-ledger.test.mjs'],
        gate: 'not an absolute path is ignored',
    },
    {
        id: 'spill-window-inclusive',
        what: 'the retention window includes a file exactly at the cutoff',
        file: 'lib/shells/spill-retention.js',
        find: "const expired = options.retentionMs === null ? [] : sorted.filter(item => item.mtimeMs < cutoff);",
        replace: "const expired = options.retentionMs === null ? [] : sorted.filter(item => item.mtimeMs <= cutoff);",
        command: ['--test', 'test/local/spill-retention-sweep.test.mjs'],
        gate: 'exactly the window old is kept',
    },
    {
        id: 'partial-completion-failed',
        what: 'a stored failed flag outranks a partial status',
        file: 'lib/kernel/tool-usage.js',
        find: '        const failed = !partial && (row.failed === true || !completedRow);',
        replace: '        const failed = row.failed === true || (!partial && !completedRow);',
        command: ['--test', 'test/local/usage-partial-completion.test.mjs'],
        gate: 'read back as partial',
    },
    {
        id: 'uninstall-json-ignored',
        what: 'uninstall accepts --json and prints prose',
        file: 'bin/dsh-ops.mjs',
        find: "      if (values.json === true) {",
        replace: '      if (false) {',
        command: ['--test', 'test/local/cli-json-flag.test.mjs'],
        gate: 'uninstall refuses --json',
    },
    {
        id: 'temp-artefacts-unmeasured',
        what: 'the uninstall report counts spill directories but never their files',
        file: 'lib/cli/uninstall.js',
        find: '        for (const file of files.entries) {',
        replace: '        for (const file of []) {',
        command: ['--test', 'test/local/uninstall-temp-artefacts.test.mjs'],
        gate: 'are counted, and decoys are not',
    },
    {
        id: 'cut-splits-surrogate',
        what: 'the trace cuts the command inside a character',
        file: 'lib/shells/persistent-bash.js',
        find: '    const whole = last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;',
        replace: '    const whole = cut;',
        command: ['--test', 'test/local/bash-frame-masking.test.mjs'],
        gate: 'never inside one',
    },
    {
        id: 'mask-only-assignments',
        what: 'the frame trace masks NAME=value and nothing else',
        file: 'lib/shells/persistent-bash.js',
        find: "        .replace(URL_USERINFO, '$1<masked>@')\n        .replace(AUTH_HEADER, '$1<masked>')\n        .replace(SECRET_FLAG, '$1<masked>')\n",
        replace: '',
        command: ['--test', 'test/local/bash-frame-masking.test.mjs'],
        gate: 'every credential shape in a command is masked',
    },
    {
        id: 'frame-trace-dropped',
        what: 'a settled frame leaves no record when tracing is on',
        file: 'lib/shells/persistent-bash.js',
        find: '            traceFrame(seed, answer, Date.now() - startedAt);',
        replace: '            void seed;',
        command: ['--test', 'test/local/bash-frame-trace.test.mjs'],
        gate: 'nothing is recorded until tracing is asked for, and then one line per frame',
    },
    {
        id: 'parent-keyed-by-path',
        what: 'the parent pool ignores which file is at the path',
        file: 'lib/shells/persistent-bash.js',
        find: 'const keyOf = () => pathKey + "|" + identityOf(binary);',
        replace: 'const keyOf = () => pathKey;',
        command: ['--test', 'test/local/persistent-bash-binary-identity.test.mjs'],
        gate: 'a rebuilt binary must be served by a new parent',
    },
    {
        id: 'spill-age-ignored',
        what: 'every spill is reclaimable, however young',
        file: 'lib/cli/cache-reclaim.js',
        find: 'const expired = age >= SPILL_RETENTION_MS;',
        replace: 'const expired = true;',
        command: ['--test', 'test/local/spill-reclaim.test.mjs'],
        gate: 'only a spill past the retention age is reclaimable',
    },
    {
        id: 'spill-back-in-the-fence',
        what: 'spills go back into the session write fence',
        file: 'lib/execution/spill.js',
        find: 'const directory = spillDir(sessionId);',
        replace: 'const directory = sessionTempDir(sessionId);',
        command: ['--test', 'test/local/read-spill.test.mjs'],
        gate: 'the full value is written once and the receipt keeps a preview',
    },
    {
        id: 'orphan-export',
        what: 'an exported value nothing outside its file uses',
        file: 'lib/cli/doctor.js',
        find: "export const DOCTOR_SCHEMA = 'dsh-ops/doctor@1';",
        replace: "export const DOCTOR_SCHEMA = 'dsh-ops/doctor@1';\nexport const UNUSED_PROBE = 1;",
        command: ['--test', 'test/local/public-surface.test.mjs'],
        gate: 'the lib export surface stays inside its budget',
    },
    {
        id: 'usage-three-state',
        what: 'the usage summary stops telling paging from failure',
        file: 'lib/kernel/tool-usage.js',
        find: 'const failed = !partial && (row.failed === true || !completedRow);',
        replace: 'const failed = false;',
        command: ['--test', 'test/local/usage-three-states.test.mjs'],
        gate: 'a paged call is not a failure',
    },
    {
        id: 'expected-refusal',
        what: 'the doctor counts every ledger error as expected',
        file: 'lib/cli/doctor.js',
        find: "    if (record?.site === 'kernel:result' && record?.reason === 'cleanup-failed' && record?.action === 'read-only')",
        replace: '    if (record !== undefined)',
        command: ['--test', 'test/local/doctor.test.mjs'],
        gate: 'a real error still warns',
    },
    {
        id: 'capability-three-state',
        what: 'an unprobed capability reads as unsupported',
        file: 'lib/execution/capability-cache.js',
        find: 'bash: entry.bash === true ? true : entry.bash === false ? false : undefined',
        replace: 'bash: entry.bash === true',
        command: ['--test', 'test/local/capability-cache.test.mjs'],
        gate: 'an entry written before a channel existed is re-asked, not read as no',
    },
    {
        id: 'grant-change-throws',
        what: 'a caller grant that disagrees with the remembered cache root throws instead of answering without a cache',
        file: 'lib/kernel/result-storage.js',
        find: "ctx.logger?.warn?.('dsh-ops: the session result cache grant changed; this call runs without a result cache');",
        replace: "throw new Error('Session cache grant changed');",
        command: ['--test', 'test/local/result-grant-change.test.mjs'],
        gate: 'a grant that names a different cache root yields no cache instead of throwing',
    },
    {
        id: 'batch-record-dropped',
        what: 'a batch still running after the bounded wait loses its host record',
        file: 'lib/execution/monitored.js',
        find: "if (!['running', 'stopping'].includes(view?.status))",
        replace: 'if (true)',
        command: ['--test', 'test/local/batch-job-retention.test.mjs'],
        gate: 'a batch still running after the bounded wait keeps its record',
    },
    {
        id: 'preset-identity-stale',
        what: 'the preset resolver never asks the recorded selection, so a lagging projection wins',
        file: 'lib/consumer/identity.js',
        find: "if (entry && entry.meta?.error !== true && typeof entry.value === 'string' && entry.value !== '')",
        replace: 'if (false)',
        command: ['--test', 'test/local/preset-identity-sources.test.mjs'],
        gate: 'a registry that cannot compose falls through to the recorded selection, not the projection',
    },
    {
        id: 'preset-source-unreported',
        what: 'the answer stops saying which source gave it',
        file: 'lib/consumer/identity.js',
        find: '    note(ctx, agent?.session, resolved.source);',
        replace: '    void resolved;',
        command: ['--test', 'test/local/preset-identity-sources.test.mjs'],
        gate: 'the answer names the source that gave it',
    },
    {
        id: 'preset-source-unrecorded',
        what: 'the answer is no longer written where it can be read back',
        file: 'lib/consumer/identity.js',
        find: '        recordPresetSource(process.env, session.id, source);',
        replace: '        void session.id;',
        command: ['--test', 'test/local/preset-identity-sources.test.mjs'],
        gate: 'the answer is recorded where doctor can read it',
    },
    {
        id: 'deferred-note-frame',
        what: 'a deferred note stops naming the line that threw',
        file: 'lib/publication/deferred.js',
        find: "    return frame === undefined ? text : frame + ' | ' + text;",
        replace: '    return text;',
        command: ['--test', 'test/local/deferred-teardown.test.mjs'],
        gate: 'a note names the frame that threw, in front of the message',
    },
    {
        id: 'usage-code-dropped',
        what: 'a failed call records no code again',
        file: 'lib/kernel/tool-usage.js',
        find: '    return { ...(code === undefined ? {} : { code }), ...(phase === undefined ? {} : { phase }) };',
        replace: '    return {};',
        command: ['--test', 'test/local/usage-three-states.test.mjs'],
        gate: 'a failed call records the code and phase it died with',
    },
    {
        id: 'doctor-preset-shape-trusted',
        what: 'a preset record with no source is reported as an answer again',
        file: 'lib/cli/doctor.js',
        find: "    if (typeof source !== 'string' || source === '' || !Number.isFinite(newest[1]?.at))",
        replace: '    if (false)',
        command: ['--test', 'test/local/doctor-state-shapes.test.mjs'],
        gate: 'a preset record with no usable source is reported as damage, not as an answer',
    },
    {
        id: 'doctor-resident-frame-trusted',
        what: 'an unreadable frame count is printed as NaN again',
        file: 'lib/cli/doctor.js',
        find: '        if (!Number.isFinite(frames) || !Number.isFinite(fallbacks)) {',
        replace: '        if (false) {',
        command: ['--test', 'test/local/doctor-state-shapes.test.mjs'],
        gate: 'a resident snapshot with no readable frame count never prints NaN',
    },
    {
        id: 'resident-health-ignores-home',
        what: 'the snapshot path ignores DSH_HOME and lands in the operator home again',
        file: 'lib/execution/resident-health.js',
        find: "    return join(dshHome(env), 'dsh-ops', 'resident-health.json');",
        replace: "    return join(dshHome({}), 'dsh-ops', 'resident-health.json');",
        command: ['--test', 'test/local/resident-health.test.mjs'],
        gate: 'a test run never writes the operator state directory',
    },
    {
        id: 'capability-cache-ignores-home',
        what: 'the capability verdict ignores DSH_HOME and lands in the operator directory again',
        file: 'lib/execution/capability-cache.js',
        find: "    return join(stateDirectory(env), 'capabilities.json');",
        replace: "    return join(stateDirectory({}), 'capabilities.json');",
        command: ['--test', 'test/local/capability-cache.test.mjs'],
        gate: 'a run with its own DSH_HOME keeps its capability verdict to itself',
    },
    {
        id: 'spawn-trace-ignores-home',
        what: 'the spawn trace ignores DSH_HOME and reads the marker from the operator directory again',
        file: 'lib/execution/spawn-trace.js',
        find: "    return env.DSH_OPS_SPAWN_TRACE_MARKER || join(stateDirectory(env), 'spawn-trace.on');",
        replace: "    return env.DSH_OPS_SPAWN_TRACE_MARKER || join(stateDirectory({}), 'spawn-trace.on');",
        command: ['--test', 'test/local/spawn-trace.test.mjs'],
        gate: 'a run with its own DSH_HOME keeps its trace paths to itself',
    },
    {
        id: 'description-names-native-alias',
        what: 'a shared description names a tool by the alias only native mode has',
        file: 'lib/capabilities/file.js',
        find: 'glob filters files as in the grep tool.',
        replace: 'glob filters files as in ops_grep.',
        command: ['--test', 'test/local/capability-descriptions.test.mjs'],
        gate: 'no description names another tool by a mode-specific alias',
    },
    {
        id: 'batch-partial-advises-paging',
        what: 'a batch partial tells the caller to page a job id with ops_result',
        file: 'lib/projections/ptc/outcome.js',
        find: "String(data.detailsRef ?? '').startsWith('ref://')",
        replace: 'true',
        command: ['--test', 'test/local/outcome-guidance.test.mjs'],
        gate: 'test\local\outcome-guidance.test.mjs',
    },
    {
        id: 'hoist-rewrites-envelope-path',
        what: 'hoisting rewrites an envelope that already carries the path',
        file: 'lib/projections/ptc/outcome.js',
        find: "if (!HOISTING_TOOLS.has(tool) || data.path !== undefined || !Array.isArray(data.items) || data.items.length < 2)",
        replace: "if (!HOISTING_TOOLS.has(tool) || !Array.isArray(data.items) || data.items.length < 2)",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'a one-line page and an envelope that already has a path are left alone',
    },
    {
        id: 'hoist-single-row',
        what: 'hoisting applies to a one-row page and adds an envelope key that saves nothing',
        file: 'lib/projections/ptc/outcome.js',
        find: "if (!HOISTING_TOOLS.has(tool) || data.path !== undefined || !Array.isArray(data.items) || data.items.length < 2)",
        replace: "if (!HOISTING_TOOLS.has(tool) || data.path !== undefined || !Array.isArray(data.items) || data.items.length < 1)",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'a one-row page keeps its only path',
    },
    {
        id: 'hoist-mixed-paths',
        what: 'a page whose rows name different files is hoisted under the first path',
        file: 'lib/projections/ptc/outcome.js',
        find: "if (!data.items.every((item) => record(item)?.path === shared))",
        replace: "if (false)",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'a page whose rows disagree keeps every per-row path',
    },
    {
        id: 'grep-groups-reverse-order',
        what: 'grouping reverses the matches inside one group',
        file: 'lib/projections/ptc/outcome.js',
        find: "groups[at].matches.push(rest);",
        replace: "groups[at].matches.unshift(rest);",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'a grep page spread over files groups its matches under one path per file',
    },
    {
        id: 'grep-groups-keep-path',
        what: 'grouping keeps the path on each match, so nothing is saved',
        file: 'lib/projections/ptc/outcome.js',
        find: "const { path: _path, ...rest } = item;",
        replace: "const rest = item;",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'a grep page spread over files groups its matches under one path per file',
    },
    {
        id: 'grep-groups-count-rows',
        what: 'count rows without an integer line are grouped like line matches',
        file: 'lib/projections/ptc/outcome.js',
        find: "if (!rows.every((item) => record(item) && typeof item.path === 'string' && Number.isSafeInteger(item.line)))",
        replace: "if (!rows.every((item) => record(item) && typeof item.path === 'string'))",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'a count-mode grep page (path + count rows) is left flat',
    },
    {
        id: 'hoist-no-items-throws',
        what: 'hoisting reads items without checking it is an array',
        file: 'lib/projections/ptc/outcome.js',
        find: "if (!HOISTING_TOOLS.has(tool) || data.path !== undefined || !Array.isArray(data.items) || data.items.length < 2)",
        replace: "if (!HOISTING_TOOLS.has(tool) || data.path !== undefined || data.items.length < 2)",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'a page without items streams through unchanged',
    },
    {
        id: 'grep-groups-any-tool',
        what: 'grouping applies to every tool, not only grep',
        file: 'lib/projections/ptc/outcome.js',
        find: "if (tool !== 'grep' || data.path !== undefined || !Array.isArray(data.items) || data.items.length < 2)",
        replace: "if (data.path !== undefined || !Array.isArray(data.items) || data.items.length < 2)",
        command: ['--test', 'test/local/item-path-hoist.test.mjs'],
        gate: 'only grep groups rows: a mixed-path inspect page stays flat',
    },
    {
        id: 'read-files-hoist-mixed-path',
        what: 'read_files drops a row path that differs from the file entry',
        file: 'lib/projections/ptc/outcome.js',
        find: "if (!entry.items.every((line) => record(line)?.path === path))",
        replace: "if (false)",
        command: ['--test', 'test/local/read-files-path-hoist.test.mjs'],
        gate: 'mixed, single-row, or mismatched paths stay as they are',
    },
    {
        id: 'read-files-hoist-returns-entry',
        what: 'read_files leaves the row path in place instead of dropping it',
        file: 'lib/projections/ptc/outcome.js',
        find: "items: entry.items.map(",
        replace: "items: entry.items.slice(",
        command: ['--test', 'test/local/read-files-path-hoist.test.mjs'],
        gate: 'read_files hoists each file page path onto the file entry',
    },
    {
        id: 'pause-mask-template-interpolation',
        what: 'a wait inside a template interpolation is masked as text',
        file: 'lib/shells/program-pause-guard.js',
        find: "if (ch === '$' && code[at + 1] === '{') {",
        replace: "if (false) {",
        command: ['--test', 'test/local/program-pause.test.mjs'],
        gate: 'a template interpolation is code, and a regex literal is not',
    },
    {
        id: 'pause-mask-regex-literal',
        what: 'a regex literal is read as code, so a timer inside it looks like a wait',
        file: 'lib/shells/program-pause-guard.js',
        find: "if (char === '/' && exprStart() && regex()) {",
        replace: "if (false) {",
        command: ['--test', 'test/local/program-pause.test.mjs'],
        gate: 'a template interpolation is code, and a regex literal is not',
    },
    {
        id: 'binary-stream-gets-notice',
        what: 'a cut binary stream gets a sentence appended to its bytes',
        file: 'lib/shells/execution.js',
        find: "    const binary = text.includes('\\u0000');",
        replace: '    const binary = false;',
        command: ['--test', 'test/local/bash-output-tail.test.mjs'],
        gate: 'a cut binary stream keeps its bytes: the flag says it was cut, the text says nothing',
    },
    {
        id: 'cut-without-spill-silent',
        what: 'a stream the host cut without a spill file reads as if it were complete',
        file: 'lib/shells/execution.js',
        find: "    const notice = read.lossy === true && tail === ''",
        replace: '    const notice = false',
        command: ['--test', 'test/local/bash-output-tail.test.mjs'],
        gate: 'a cut stream with no spill file says so instead of looking continuous',
    },
    {
        id: 'spill-nextindex-unchanged',
        what: 'a spilled file list keeps the worker nextIndex and points past the files it dropped',
        file: 'lib/execution/spill.js',
        find: "            ? { nextIndex: PREVIEW_ITEMS, pending: Math.max(0, value.total - PREVIEW_ITEMS) }",
        replace: '            ? {}',
        command: ['--test', 'test/local/read-spill.test.mjs'],
        gate: 'a spilled file list resumes from the first file the receipt did not show',
    },
    {
        id: 'usage-planned-counted-failed',
        what: 'a planned dry run is counted as a failed call again',
        file: 'lib/kernel/tool-usage.js',
        find: '        const completedRow = planned || row.ok === true || row.status === \'completed\';',
        replace: '        const completedRow = row.ok === true || row.status === \'completed\';',
        command: ['--test', 'test/local/usage-three-states.test.mjs'],
        gate: 'a planned dry run is a completed call, not a failure',
    },
    {
        id: 'write-planned-counted-failed',
        what: 'the shared verdict treats a planned dry run as failed',
        file: 'lib/kernel/tool-usage.js',
        find: '    const completed = status === \'completed\' || planned;',
        replace: '    const completed = status === \'completed\';',
        command: ['--test', 'test/local/usage-three-states.test.mjs'],
        gate: 'the verdict for one status lives in one place',
    },
    {
        id: 'truncation-cause-invented',
        what: 'an unnamed truncation is labelled output-budget again',
        file: 'lib/projections/ptc/outcome.js',
        find: "        ? cause : undefined;",
        replace: "        ? cause : data.truncated === true ? 'output-budget' : undefined;",
        command: ['--test', 'test/local/truncation-cause-honest.test.mjs'],
        gate: 'an unnamed truncation is reported without a cause',
    },
    {
        id: 'resident-parent-shown-unused',
        what: 'the resident report calls a serving parent shell an unused channel',
        file: 'lib/cli/shape.js',
        find: "path === 'resident' ? 'resident' : path === 'parent' ? 'parent'",
        replace: "path === 'resident' ? 'resident' : path === 'parent' ? 'unused'",
        command: ['--test', 'test/local/resident-cli.test.mjs'],
        gate: 'a parent shell is not reported as unused',
    },
    {
        id: 'contract-code-unlisted',
        what: 'a code the tools emit is dropped from the published contract again',
        file: 'lib/kernel/errors.js',
        find: '    TIMEOUT: settled,',
        replace: '    // TIMEOUT removed',
        command: ['--test', 'test/local/error-codes-listed.test.mjs'],
        gate: 'every code the code emits is in the published contract',
    },
    {
        id: 'fail-verdict-drops-duration',
        what: 'a steered failure is recorded without how long the acceptance ran',
        file: 'lib/components/delivery-gate/index.js',
        find: "verdict({ verdict: 'fail', code: result.code, digest: seen.digest, scope: seen.scope, rounds, steered: true, durationMs: millis(result.seconds) });",
        replace: "verdict({ verdict: 'fail', code: result.code, digest: seen.digest, scope: seen.scope, rounds, steered: true });",
        command: ['--test', 'test/local/gate-verdict-log.test.mjs'],
        gate: 'a failure that is steered and one whose budget is spent are distinguishable',
    },
    {
        id: 'disk-skips-hidden',
        what: 'the disk report keeps the skip counts in JSON and drops them from the text',
        file: 'lib/disk/status.js',
        find: '    if (skippedRows.length > 0) {',
        replace: '    if (false) {',
        command: ['--test', 'test/local/disk-status-render.test.mjs'],
        gate: 'entries the walk passed over are named with the reasons it recorded',
    },
    {
        id: 'doctor-skips-ignored',
        what: 'the doctor summary calls a row with skipped entries a total',
        file: 'lib/cli/doctor.js',
        find: 'Number(row?.skippedCount ?? 0) > 0).length',
        replace: 'false).length',
        command: ['--test', 'test/local/doctor-disk-lower-bound.test.mjs'],
        gate: 'a row that skipped entries without hitting the cap is also a lower bound',
    },
    {
        id: 'disk-truncation-hidden',
        what: 'the disk summary reports a lower bound as if it were a total',
        file: 'lib/cli/doctor.js',
        find: "    const suffix = parts.length === 0 ? '' : ' (lower bound: ' + parts.join('; ') + ')';",
        replace: "    const suffix = '';",
        command: ['--test', 'test/local/doctor-disk-lower-bound.test.mjs'],
        gate: 'a walk that hit its cap says the numbers are a lower bound',
    },
    {
        id: 'parent-death-cause-dropped-died',
        what: 'a dead parent is recorded without the exit status that explains it',
        file: 'lib/shells/persistent-bash.js',
        find: '                recordFallback("bash", "parent-died:" + cause);',
        replace: '                recordFallback("bash", "parent-died");',
        command: ['--test', 'test/local/persistent-bash-died.test.mjs'],
        gate: 'a dead parent names its exit code, and the refusal repeats that cause',
    },
    {
        id: 'parent-death-cause-dropped-live',
        what: 'the live path records a dead parent without the exit status that explains it',
        file: 'lib/shells/persistent-bash.js',
        find: '                recordFallback("bash", "parent-died:" + cause);',
        replace: '                recordFallback("bash", "parent-died");',
        command: ['--test', 'test/local/persistent-bash-death-live.test.mjs'],
        gate: 'a parent killed mid-call is recorded with the signal that killed it',
    },
    {
        id: 'parent-exit-status-dropped-adapter',
        what: 'the adapter throws away the exit status the host resolved done with',
        file: 'lib/shells/persistent-bash.js',
        find: 'onExit: (callback) => { Promise.resolve(handle.done).then((info) => callback(info?.exitCode, info?.signal), (error) => callback(undefined, undefined, error?.code)); },',
        replace: 'onExit: (callback) => { Promise.resolve(handle.done).then(() => callback(), () => callback()); },',
        command: ['--test', 'test/local/persistent-bash-adapter.test.mjs'],
        gate: 'the host exit status survives the adapter and names the death',
    },
    {
        id: 'parent-broken-cause-forgotten',
        what: 'the ten-minute refusal forgets the cause the death recorded',
        file: 'lib/shells/persistent-bash.js',
        find: '                recordFallback("bash", "parent-broken:" + broken.cause);',
        replace: '                recordFallback("bash", "parent-broken");',
        command: ['--test', 'test/local/persistent-bash-died.test.mjs'],
        gate: 'a dead parent names its exit code, and the refusal repeats that cause',
    },
    {
        id: 'liveness-probe-uses-get',
        what: 'the liveness probe asks with a safe lookup that never throws',
        file: 'lib/publication/deferred.js',
        find: '        ctx.tools;',
        replace: "        ctx.get('tools');",
        command: ['--test', 'test/local/deferred-teardown.test.mjs'],
        gate: 'a scope that cannot resolve a service is a teardown',
    },
    {
        id: 'usage-no-rotation',
        what: 'the usage ledger grows without bound again',
        file: 'lib/kernel/tool-usage.js',
        find: '        rotateIfNeeded(file);',
        replace: '        void file;',
        command: ['--test', 'test/local/usage-rotation.test.mjs'],
        gate: 'an oversized ledger is rotated once, and the new line lands in the fresh file',
    },
    {
        id: 'entry-liveness-unchecked',
        what: 'a retired entry ctx is asked for its registration again and throws',
        file: 'lib/session-shells.js',
        find: '            if (!liveEntry(entry))',
        replace: '            if (!entry.ctx)',
        command: ['--test', 'test/local/session-shells-liveness-guard.test.mjs'],
        gate: 'every place that touches an entry context asks whether it is still live',
    },
    {
        id: 'deferred-teardown-hidden',
        what: 'a deferred failure at teardown counts as an unexpected error again',
        file: 'lib/cli/doctor.js',
        find: "    return record?.reason === 'deferred-failed' && record?.action === 'teardown';",
        replace: '    return false;',
        command: ['--test', 'test/local/doctor.test.mjs'],
        gate: 'a deferred failure at teardown is expected, one during a live session is not',
    },
    {
        id: 'receipt-merge-lost',
        what: 'a stage writes a receipt that forgets the hand-written provenance',
        file: 'lib/execution/provenance.js',
        find: 'return { ...existing, ...owned };',
        replace: 'return { ...owned };',
        command: ['--test', 'test/local/provenance-receipt-merge.test.mjs'],
        gate: 'a written receipt keeps its provenance',
    },
    {
        id: 'release-provenance',
        what: 'a runtime payload stops matching its receipt',
        file: 'runtime/win32-x64/provenance.json',
        find: '"version"',
        replace: '"version_probe"',
        command: ['bin/check-release.mjs'],
        gate: 'the payload matches its provenance receipt',
        skipOn: "process.platform !== 'win32'",
    },
    {
        id: 'silent-catch',
        what: 'a catch swallows a failure without saying why',
        file: 'lib/cli/doctor.js',
        append: 'function __silentProbe() { try { return 1; } catch { } }\n',
        command: ['bin/check-silent-catches.mjs'],
        gate: 'every silent catch says why',
    },
    {
        id: 'client-baseline',
        what: 'the bundle baseline pins a difference that no longer exists',
        file: 'bin/client-baseline.json',
        find: '"differences": []',
        replace: '"differences": [{ "key": "lib/ghost.js", "kind": "missing-module" }]',
        command: ['bin/check-client.mjs'],
        gate: 'the bundle baseline still describes the tree',
    },
    {
        id: 'export-budget',
        what: 'the export budget is exceeded',
        file: 'test/local/public-surface.test.mjs',
        // Anchor on the assignment, not on a number: bumping the budget used to strand this entry.
        find: 'const BUDGET = ',
        replace: 'const BUDGET = 1; // ',
        command: ['--test', 'test/local/public-surface.test.mjs'],
        gate: 'the lib export surface stays inside its budget',
    },    {
        id: 'call-effects',
        what: 'a plan that changed nothing is reported as possible effect',
        file: 'lib/execution/call-effects.js',
        find: "        return args?.action !== 'plan';",
        replace: "        return true;",
        command: ['--test', 'test/local/call-effects.test.mjs'],
        gate: 'a plan computes revisions and applies nothing',
    },
    {
        id: 'grace-ceiling',
        what: 'graceMs accepts any positive number again',
        file: 'lib/shells/constants.js',
        find: 'export const MAX_GRACE_MS = 60_000;',
        replace: 'export const MAX_GRACE_MS = 9007199254740991;',
        command: ['--test', 'test/local/bash-budget.test.mjs'],
        gate: 'a grace period above the ceiling is refused with the number that applies',
    },
    {
        id: 'tool-registry-shape',
        what: 'the adapter forgets the 0.3.0 get-all shape',
        file: 'lib/adapter/dsh/tool-registry.js',
        find: "    if (tools !== undefined && tools !== null && typeof tools.getAll === 'function') {",
        replace: '    if (false) {',
        command: ['--test', 'test/local/tool-registry-adapter.test.mjs'],
        gate: 'the 0.3 shape answers from getAll and ignores the captured set',
    },
    {
        id: 'ledger-note',
        what: 'the diagnosis line stops carrying the message it summarized',
        file: 'lib/cli/doctor.js',
        find: "typeof last?.note === 'string' && last.note !== ''",
        replace: 'false',
        command: ['--test', 'test/local/doctor.test.mjs'],
        gate: 'only recent ledger errors count',
    },
    {
        id: 'no-script-skipped',
        what: 'a workspace with nothing to run is recorded as a broken gate again',
        file: 'lib/components/delivery-gate/index.js',
        find: "verdict({ verdict: 'skipped', reason: 'no-script' });",
        replace: "verdict({ verdict: 'unavailable', reason: 'no-script' });",
        command: ['--test', 'test/local/gate-verdict-log.test.mjs'],
        gate: 'a workspace with no acceptance script is recorded once, not every turn',
    },
    {
        id: 'unchanged-without-tree',
        what: 'a digest that hashed only the script still excuses a rerun',
        file: 'lib/components/delivery-gate/index.js',
        find: "            && observed?.scope === 'script+git'",
        replace: '            && true',
        command: ['--test', 'test/local/delivery-gate-digest.test.mjs'],
        gate: 'a digest that only covers the script never skips a rerun',
    },
    {
        id: 'verdict-stamp',
        what: 'a verdict no longer records the commit it judged',
        file: 'lib/delivery-gate/verdict-log.js',
        find: "'digest', 'scope', 'head', 'tree',",
        replace: "'digest', 'scope',",
        command: ['--test', 'test/local/gate-tree-stamp.test.mjs'],
        gate: 'the ledger keeps the stamp and drops fields outside the shape',
    },
    {
        id: 'doctor-source',
        what: 'the report no longer says which code it judged',
        file: 'lib/cli/doctor.js',
        find: "    const source = report?.source ?? { state: 'none' };",
        replace: "    const source = { state: 'none' };",
        command: ['--test', 'test/local/doctor-source.test.mjs'],
        gate: 'the rendered header carries the commit, or says why there is none',
    },
    {
        id: 'gate-env-scrubbed',
        what: 'the acceptance script inherits the host environment again',
        file: 'lib/delivery-gate/gate.js',
        find: "{ cwd, env: scrubbedEnv(), windowsHide: true, detached: !win }",
        replace: "{ cwd, env: process.env, windowsHide: true, detached: !win }",
        command: ['--test', 'test/local/gate-child-env.test.mjs'],
        gate: 'the spawned script sees the scrubbed environment, never the raw one',
    },
    {
        id: 'probe-failure-not-cached',
        what: 'a failed probe is written down as a permanent no',
        file: 'lib/execution/resident-client.js',
        find: 'if (entry.capabilities === undefined) {',
        replace: 'if (false) {',
        command: ['--test', 'test/local/capability-cache.test.mjs'],
        gate: 'a probe that failed is not an answer, so the next process asks again',
    },
    {
        id: 'spawn-error-skipped',
        what: 'an asynchronous spawn error blocks the turn instead of skipping',
        file: 'lib/delivery-gate/gate.js',
        find: "skip('spawn error: ' + String(error instanceof Error ? error.message : error));",
        replace: "finish(null);",
        command: ['--test', 'test/local/gate-child-env.test.mjs'],
        gate: 'an asynchronous spawn error skips the run instead of failing the workspace',
    },
    {
        id: 'frame-stderr-reset',
        what: 'the resident worker keeps its stderr history across frames',
        file: 'lib/execution/resident.js',
        find: "state.stderr = '';",
        replace: 'void 0;',
        command: ['--test', 'test/local/resident-worker.test.mjs'],
        gate: 'stderr belongs to one frame, not to the process history',
    },
    {
        id: 'hijack-path-vars',
        what: 'PYTHONPATH and friends reach the acceptance script again',
        file: 'lib/delivery-gate/child-env.js',
        find: '|PYTHONPATH|PYTHONHOME|',
        replace: '|',
        command: ['--test', 'test/local/gate-child-env.test.mjs'],
        gate: 'paths that make an interpreter load unwanted code are stripped too',
    },
    {
        id: 'abort-is-timeout',
        what: 'a cancelled run claims it timed out',
        file: 'lib/delivery-gate/gate.js',
        find: 'timedOut: timedOut === true,',
        replace: 'timedOut: timedOut === true || aborted === true,',
        command: ['--test', 'test/local/gate-child-env.test.mjs'],
        gate: 'a cancelled run settles even when the pipes never close',
    },
    {
        id: 'pool-persist-throttle',
        what: 'the pool counters write the snapshot on every served frame',
        file: 'lib/execution/resident-health.js',
        find: "    if (counters.instances === 0 || Date.now() - lastPersist >= PERSIST.frameMs)",
        replace: "    if (moved || Date.now() - lastPersist >= PERSIST.frameMs)",
        command: ['--test', 'test/local/resident-health.test.mjs'],
        gate: 'pool counters ride along so a burst leaves a number behind',
    },
    {
        id: 'persistent-subshell',
        what: 'user code runs inside the parent shell instead of a clean subshell',
        file: 'lib/shells/persistent-shell.js',
        find: '"(" + envScript(env, instance.envApplied)',
        replace: '"" + envScript(env, instance.envApplied)',
        command: ['--test', 'test/local/persistent-shell.test.mjs'],
        gate: 'a call that changes cwd or exports cannot leak',
    },
    {
        id: 'verify-suite-always-skips',
        what: 'the gate skips every run, so a changed tree is never tested',
        file: 'scripts/verify-suite.mjs',
        find: 'if (!force && previous?.key === computed.key) {',
        replace: 'if (!force) {',
        command: ['--test', 'test/local/verify-suite.test.mjs'],
        gate: 'an unchanged tree skips both gates',
    },
    {
        id: 'verify-suite-stamps-a-failure',
        what: 'a failed gate still records a green stamp',
        file: 'scripts/verify-suite.mjs',
        find: '    if (failed !== undefined)\n        return 1;',
        replace: '    if (failed !== undefined)\n        console.error("mutation: ignoring the failure");',
        command: ['--test', 'test/local/verify-suite.test.mjs'],
        gate: 'a failing gate exits 1 and leaves the stamp alone',
    },
    {
        id: 'niubash-doc-drift',
        what: 'the bundled shell doc stops naming the TEMP dependency its own test pins',
        file: 'docs/shell-coexistence.md',
        find: 'and the payload ignores `TMPDIR`',
        replace: 'and the payload reads `TMPDIR`',
        command: ['--test', 'test/local/niubash-limits.test.mjs'],
        gate: 'both shells docs state the TEMP dependency',
    },
    {
        id: 'host-smoke-ok',
        what: 'the mount proof reports success without checking its steps',
        file: 'lib/execution/host-smoke.js',
        find: '    record.ok = steps.length > 0 && steps.every((entry) => entry.ok === true);',
        replace: '    record.ok = true;',
        command: ['--test', 'test/local/host-smoke.test.mjs'],
        gate: 'a service whose spawn reads private state fails the spawn step and names the reason',
    },
    {
        id: 'anchor-cache',
        what: 'every anchored path resolves its root again',
        file: 'lib/authority-paths.js',
        find: "    const hit = anchorCache.get(key);",
        replace: "    const hit = undefined; // the cache is skipped: every call resolves the anchor again",
        command: ['test/local/authority-anchor-cache.test.mjs'],
        gate: 'a repeated anchor must come from the cache',
    },
    {
        id: 'usage-dir-retry',
        what: 'a ledger directory removed at runtime is never recreated',
        file: 'lib/kernel/tool-usage.js',
        find: "            preparedDirs.delete(path.dirname(file));",
        replace: "            // the memo is not cleared: the retry cannot create the directory",
        command: ['--test', 'test/local/tool-usage.test.mjs'],
        gate: 'a ledger directory removed underneath the process is recreated, not lost',
    },
    {
        id: 'credential-roots-memo-key',
        what: 'the memoized credential roots ignore an environment that widens them',
        file: 'lib/credential-policy.js',
        find: "const key = [resolvedHome ?? '', env?.DSH_HOME ?? '', env?.[DENY_ENV] ?? ''].join('\\u0000');",
        replace: "const key = [resolvedHome ?? ''].join('\\u0000');",
        command: ['test/local/credential-roots.test.mjs'],
        gate: 'the credential roots memo still keys on the deny environment',
    },
    {
        id: 'retire-waits-for-reap',
        what: 'a retirement waits for the process to be reaped before it reaches the snapshot',
        file: 'lib/execution/resident.js',
        find: '        // same width again, which the change check turns into a no-op.\n        announce();',
        replace: '        // same width again, which the change check turns into a no-op.',
        command: ['--test', 'test/local/resident-worker.test.mjs'],
        gate: 'a retirement reaches the snapshot when the process never settles',
    },
    {
        id: 'retire-not-persisted',
        what: 'a pool that loses an instance leaves the snapshot at the old width',
        file: 'lib/execution/resident.js',
        find: "            live.delete(state);\n            stats.instances = live.size;\n            announce();\n            disarmIdle(state);\n            settle(state, { kind: 'died', exitCode: state.exitCode, signal: outcome?.signal ?? null });",
        replace: "            live.delete(state)\n            stats.instances = live.size;\n            disarmIdle(state);\n            settle(state, { kind: 'died', exitCode: state.exitCode, signal: outcome?.signal ?? null });",
        command: ['--test', 'test/local/resident-worker.test.mjs'],
        gate: 'a retired instance is written to the snapshot, not left at the old width',
    },
    {
        id: 'storage-registry-unnarrowed',
        what: 'an unanswerable registry is read as "nothing is visible", narrowing the allowed set',
        file: 'lib/kernel/result-storage.js',
        find: '? tools !== undefined',
        replace: '? false',
        command: ['--test', 'test/local/result-storage-registry.test.mjs'],
        gate: 'a registry without schemas still yields storage, and claims every capability as a holder',
    },
    {
        id: 'cache-flat-root-blind',
        what: 'the Windows flat s-<nonce> cache layout is ignored, so status reports 0 roots while data sits there',
        file: 'lib/kernel/result-cache-gc.js',
        find: 'const flat = SHARD_NAME.test(name);',
        replace: 'const flat = false;',
        command: ['--test', 'test/local/result-cache-flat-root.test.mjs'],
        gate: 'a flat s-<nonce> root is counted, with its bytes and state',
    },
    {
        id: 'cache-grant-root-blind',
        what: 'the Windows grant directory is not descended into, so a root nested there reports 0 roots',
        file: 'lib/kernel/result-cache-gc.js',
        find: "    if (process.platform !== 'win32')\n        return [];\n    let entries;",
        replace: '    return [];\n    let entries;',
        command: ['--test', 'test/local/result-cache-flat-root.test.mjs'],
        gate: 'a cache root inside a sandbox grant directory is counted too',
    },
    {
        id: 'spill-receipt-skips-preview',
        what: 'a spilled receipt keeps the worker resume position, so following it skips the rows the preview dropped',
        file: 'lib/execution/spill.js',
        find: 'const nextOffset = Math.min(value.nextOffset ?? delivered, delivered);',
        replace: 'const nextOffset = value.nextOffset;',
        command: ['--test', 'test/local/read-spill.test.mjs'],
        gate: 'a spilled receipt resumes where its preview ends, not past the dropped rows',
    },
    {
        id: 'bash-tail-dropped',
        what: 'a truncated command output keeps only the head, so the lines that explain the failure are missing',
        file: 'lib/shells/execution.js',
        find: "const tail = read.lossy === true ? tailFromFile(read.spillPath, Buffer.byteLength(text)) : '';",
        replace: "const tail = '';",
        command: ['--test', 'test/local/bash-output-tail.test.mjs'],
        gate: 'a truncated stream ends with the tail of the spill file',
    },
    {
        id: 'bash-output-not-sanitized',
        what: 'colour codes and carriage returns reach the model untouched, wasting bytes it cannot use',
        file: 'lib/shells/execution.js',
        find: "const shown = sanitizeStreamText(endsAtStreamEnd",
        replace: "const shown = (endsAtStreamEnd",
        command: ['--test', 'test/local/bash-output-tail.test.mjs'],
        gate: 'colour codes and carriage returns are removed from text output',
    },

    {
        id: 'read-files-serialised',
        what: 'a batch read pays its read-before-edit round trips on top of the worker again',
        file: 'lib/execution/files.js',
        find: 'const observations = reads ? Promise.all(',
        replace: 'const observations = reads ? await Promise.all(',
        command: ['--test', 'test/local/read-files-observation-overlap.test.mjs'],
        gate: 'a batch read hides its observations behind the worker call',
    },    {
        id: 'anchor-freshness-ignored',
        what: 'a cached anchor is served without checking that its path still resolves the same',
        file: 'lib/authority-paths.js',
        find: '    if (hit !== undefined && fresh !== undefined && hit.kind === fresh.kind && hit.value === fresh.value)',
        replace: '    if (hit !== undefined)',
        command: ['--test', 'test/local/authority-anchor-cache.test.mjs'],
        gate: 'test\local\authority-anchor-cache.test.mjs',
    },
    // The arch/ rules gate every refactor and had no mutation at all: nothing checked that a
    // rule still fires. A dormant rule reads exactly like a satisfied one.
    {
        id: 'arch-hub-ceiling-dormant',
        what: 'the hub ceiling comparison is loosened, so a hub can grow silently',
        file: 'arch/contract.mjs',
        find: 'if (node.outdegree > ceiling) {',
        replace: 'if (node.outdegree > ceiling + 100) {',
        command: ['--test', 'test/local/arch-contract.test.mjs'],
        gate: 'test\local\arch-contract.test.mjs',
    },
    {
        id: 'arch-apply-name-skipped',
        what: 'the apply-needs-name rule stops looking at the name export',
        file: 'arch/contract.mjs',
        find: 'if (NAME_PATTERN.test(source)) continue;',
        replace: 'if (true) continue;',
        command: ['--test', 'test/local/arch-contract.test.mjs'],
        gate: 'test\local\arch-contract.test.mjs',
    },
    {
        id: 'arch-export-seeds-dropped',
        what: 'the reachability walk stops reading package.json exports, so live rows look dead',
        file: 'arch/scan.mjs',
        find: 'collect(manifest.exports);',
        replace: 'void 0;',
        command: ['--test', 'test/local/arch-contract.test.mjs'],
        gate: 'test\local\arch-contract.test.mjs',
    },
    {
        id: 'preflight-ranges-disagree',
        what: 'engines.dsh stops matching the DSH peer range the same manifest declares',
        file: 'package.json',
        find: '"dsh": ">=0.2.2-rc.1 <0.5.0-0"',
        replace: '"dsh": ">=0.2.2-rc.1 <0.4.0-0"',
        command: ['scripts/dsh-04-preflight.mjs'],
        exit: 1,
        gate: 'the 0.4 preflight reads both ranges and refuses to contradict itself',
    },
    {
        id: 'hook-hooks-path-trusted',
        what: 'the hook check stops comparing core.hooksPath, so an inert hook reads as installed',
        file: 'scripts/check-hook-installed.mjs',
        find: 'if (actual !== expected)',
        replace: 'if (false)',
        command: ['--test', 'test/local/workspace-hook.test.mjs'],
        gate: 'a hook that git will not look at is inert, and the answer says which value it found',
    },
    {
        id: 'credits-source-trusted',
        what: 'a source.json naming a script that does not exist is believed, so the radar points at nothing',
        file: 'scripts/check-credits-source.mjs',
        find: 'if (!isFile(script))',
        replace: 'if (false)',
        command: ['--test', 'test/local/credits-source.test.mjs'],
        gate: 'the script a source.json names has to be a file, not just a string',
    },
    {
        id: 'doctor-fail-label-unnamed',
        what: 'the failing check prints a state the acceptance filter cannot see, so the operator reads the summary instead of the check',
        file: 'lib/cli/doctor.js',
        find: "String(item.state ?? '?').padEnd(6)",
        replace: "String(item.state === 'fail' ? 'error' : item.state ?? '?').padEnd(6)",
        command: ['--test', 'test/local/doctor-verify-contract.test.mjs'],
        gate: 'a failing check can be named by the filter, not just counted',
    },
    {
        id: 'silent-catch-stale-pin-ignored',
        what: 'a pin that matches nothing any more is dropped instead of reported, so a stale allowlist entry stops guarding without saying so',
        file: 'bin/check-silent-catches.mjs',
        find: 'const stale = allowlist.filter(entry => !seen.has(key(entry)));',
        replace: 'const stale = [];',
        command: ['--test', 'test/local/silent-catch-audit.test.mjs'],
        gate: 'the same catch passes once a note is written, and fails again when the pin goes stale',
    },
    {
        id: 'client-baseline-stale-ignored',
        what: 'a baseline entry that matches nothing is never reported, so the guard reads as satisfied while guarding nothing',
        file: 'bin/check-client.mjs',
        find: 'if (stale.length > 0) {',
        replace: 'if (false) {',
        command: ['--test', 'test/local/client-baseline.test.mjs'],
        gate: 'a baseline entry that no longer matches anything fails the check',
    },
    {
        id: 'ptc-visibility-failopen-dropped',
        what: 'a failed probe stops keeping the official tool, so a step that could not resolve hides a tool instead of failing open',
        file: 'lib/publication/replacements.js',
        find: 'if (probeFailed)',
        replace: 'if (false)',
        command: ['--test', 'test/local/ptc-servability.test.mjs'],
        gate: 'a failed probe keeps the official tool',
    },
    {
        id: 'ptc-visibility-hides-while-unadmitted',
        what: 'the admission flag stops gating the hide, so an unadmitted replacement hides the official tool it never replaced',
        file: 'lib/publication/replacements.js',
        find: 'const hidden = candidate && published !== undefined && admitted === true;',
        replace: 'const hidden = candidate && published !== undefined;',
        command: ['--test', 'test/local/ptc-servability.test.mjs'],
        gate: 'a served, published name without a live admission stays official',
    },
    {
        id: 'alias-migration-dedupe-dropped',
        what: 'the migration stops collapsing repeated names, so a request naming one API twice loads it twice',
        file: 'lib/compat/alias.js',
        find: 'return [...new Set(names.map(migrateRawName))];',
        replace: 'return names.map(migrateRawName);',
        command: ['--test', 'test/local/ptc-lazy-publication.test.mjs'],
        gate: 'a request that names one API twice loads it once',
    },
    {
        id: 'sdk-request-ceiling-loosened',
        what: 'the documented 1-5 ceiling stops being enforced, so an oversized request is accepted',
        file: 'lib/projections/ptc/loader.js',
        find: 'input.tools.length > 5',
        replace: 'input.tools.length > 50',
        command: ['--test', 'test/local/ptc-lazy-publication.test.mjs'],
        gate: 'a request above the ceiling is refused with the bound in the message',
    },
    {
        id: 'continuation-result-nonpage-accepted',
        what: 'a result continuation without the page action decodes, so the agent follows a page that does not exist',
        file: 'lib/projections/ptc/continuation.js',
        find: "if (value.tool === 'result' && args.action !== 'page')",
        replace: 'if (false)',
        command: ['--test', 'test/local/outcome-contract.test.mjs'],
        gate: 'C11b 结果类续传必须带 page 动作',
    },
    {
        id: 'discovery-id-folding-dropped',
        what: 'a bare id lookup asks for the default page instead of exactly one row',
        file: 'lib/projections/ptc/discovery.js',
        find: "return { query: 'id:' + id, limit: 1 };",
        replace: "return { query: input.query, limit: 8 };",
        command: ['--test', 'test/local/discovery-query.test.mjs'],
        gate: 'an id lookup folds to one exact hit, and only for an id the catalogue accepts',
    },
    {
        id: 'discovery-limit-ceiling-loosened',
        what: 'the page size ceiling stops being enforced, so a caller can ask for anything',
        file: 'lib/projections/ptc/discovery.js',
        find: "|| limit < 1 || limit > 16)",
        replace: "|| limit < 1 || limit > 1600)",
        command: ['--test', 'test/local/discovery-query.test.mjs'],
        gate: 'the limit is an integer inside the range the caller may ask for',
    },
    {
        id: 'canonical-guard-dropped',
        what: 'an unknown tool stops throwing and publishes an empty schema instead',
        file: 'lib/projections/ptc/canonical-schema.js',
        find: "if (!entry || !('output' in entry))",
        replace: 'if (false)',
        command: ['--test', 'test/local/canonical-schema.test.mjs'],
        gate: 'an unknown tool has no schema, and asking for one says which tool',
    },
    {
        id: 'canonical-glob-branch-dropped',
        what: 'glob stops publishing its items schema, so a caller cannot read the rows it returns',
        file: 'lib/projections/ptc/canonical-schema.js',
        find: "else if (tool === 'glob')",
        replace: "else if (tool === 'glob-disabled')",
        command: ['--test', 'test/local/canonical-schema.test.mjs'],
        gate: 'glob publishes the two shapes it can return',
    },
    {
        id: 'policy-advertises-absent-tools',
        what: 'the renderer stops checking what is published, so guidance names tools nobody can call',
        file: 'lib/policy.js',
        find: 'if (names.has(publicToolName(raw)))',
        replace: 'if (true)',
        command: ['--test', 'test/local/policy-render.test.mjs'],
        gate: 'a tool that is not published is never advertised',
    },
    {
        id: 'policy-empty-guard-dropped',
        what: 'an empty mount renders a heading and table instead of nothing',
        file: 'lib/policy.js',
        find: 'if (!hasFiles && !hasBash && !hasPwsh && !hasDiscovery)',
        replace: 'if (false)',
        command: ['--test', 'test/local/policy-render.test.mjs'],
        gate: 'nothing published renders nothing at all',
    },
    {
        id: 'policy-shell-component-ignored',
        what: 'pwsh stays in the table after the shell component is gone, because the delete that would remove it stops running',
        file: 'lib/policy.js',
        find: 'if (!shellComponent)',
        replace: 'if (false)',
        command: ['--test', 'test/local/policy-render.test.mjs'],
        gate: 'a missing shell component does not leave pwsh in the guidance',
    },
    {
        id: 'private-path-inherited-dropped',
        what: 'the caller PATH is dropped entirely, so bash cannot find git, node or tar once the private tree stops covering them',
        file: 'lib/bash-ipc.js',
        find: '...inheritedPath.split(path.delimiter).filter(Boolean)].join(path.delimiter);',
        replace: '].join(path.delimiter);',
        command: ['--test', 'test/local/private-path-order.test.mjs'],
        gate: 'the inherited PATH survives, minus its empty entries',
    },
    {
        id: 'view-memo-epoch-ignored',
        what: 'the memo stops noticing an epoch bump, so a dispatch keeps serving the definitions from before it',
        file: 'lib/publication/registrar.js',
        find: 'if (record === undefined || record.epoch !== viewMemoEpoch) {',
        replace: 'if (record === undefined) {',
        command: ['--test', 'test/local/publication-view-memo.test.mjs'],
        gate: 'resetViewMemo forces a rebuild',
    },
    {
        id: 'view-memo-keyed-by-proxy',
        what: 'the memo is keyed by the tracking proxy, so two contexts of one service stop sharing a rebuild',
        file: 'lib/publication/registrar.js',
        find: 'const key = originalTools(tools);',
        replace: 'const key = tools;',
        command: ['--test', 'test/local/publication-view-memo.test.mjs'],
        gate: 'proxies of one service share the memo',
    },
    {
        id: 'view-memo-root-rebuilt-always',
        what: 'the root view is rebuilt on every call, so the per-epoch cache stops holding',
        file: 'lib/publication/registrar.js',
        find: 'record.root ??= toolDefinitions(tools);',
        replace: 'record.root = toolDefinitions(tools);',
        command: ['--test', 'test/local/publication-view-memo.test.mjs'],
        gate: 'the root view is cached per epoch',
    },
    {
        id: 'job-mode-swapped',
        what: 'the two modes trade places: a path inside the workspace is labelled danger-full-access and one outside is labelled workspace-write',
        file: 'lib/execution/jobs.js',
        find: ".some(root => inside(canonicalAnchor(root), selected)) ? 'workspace-write' : 'danger-full-access';",
        replace: ".some(root => inside(canonicalAnchor(root), selected)) ? 'danger-full-access' : 'workspace-write';",
        command: ['--test', 'test/local/execution-root-mode.test.mjs'],
        gate: 'a root outside the workspace and the session temp needs danger-full-access (M6)',
    },
    {
        id: 'job-mode-extra-roots-ignored',
        what: 'a declared additional writable root stops counting as writable, so a granted root is called full access',
        file: 'lib/execution/jobs.js',
        find: '...(policy.additionalWritableRoots ?? []), temp]',
        replace: 'temp]',
        command: ['--test', 'test/local/execution-root-mode.test.mjs'],
        gate: 'an explicit additional writable root counts as held when it exists (M6)',
    },
    {
        id: 'private-path-empty-entry-kept',
        what: 'an empty PATH entry survives into the child, which POSIX readers treat as the current directory',
        file: 'lib/bash-ipc.js',
        find: '.filter(Boolean)].join(path.delimiter)',
        replace: '].join(path.delimiter)',
        command: ['--test', 'test/local/private-path-order.test.mjs'],
        gate: 'an empty entry in the caller PATH does not survive into the child PATH',
    },
    {
        id: 'proxy-precedence-collapsed',
        what: 'HTTP wins over HTTPS, so an https download goes through the wrong proxy',
        file: 'lib/cli/provision-shells.js',
        find: 'env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy',
        replace: 'env.HTTP_PROXY ?? env.http_proxy',
        command: ['--test', 'test/local/proxy-env.test.mjs'],
        gate: 'the proxy precedence puts HTTPS above HTTP, and upper case above lower',
    },
    {
        id: 'proxy-blank-accepted',
        what: 'a blank proxy variable becomes an empty --proxy value instead of no proxy at all',
        file: 'lib/cli/provision-shells.js',
        find: "value.trim() !== ''",
        replace: 'true',
        command: ['--test', 'test/local/proxy-env.test.mjs'],
        gate: 'a blank or whitespace variable is not a proxy',
    },
    {
        id: 'ptc-terminal-only-any-terminal',
        what: 'one terminal tool makes the whole program terminal-only, so a mixed program earns the wrong advice',
        file: 'lib/ptc/batching-guidance.js',
        find: 'sites.every(match => TERMINAL_TOOL.test',
        replace: 'sites.some(match => TERMINAL_TOOL.test',
        command: ['--test', 'test/local/batching-guidance.test.mjs'],
        gate: 'test\local\batching-guidance.test.mjs',
    },
    {
        id: 'ptc-shell-file-work-not-a-bypass',
        what: 'file work done through the shell stops counting as bypassing the file tools',
        file: 'lib/ptc/batching-guidance.js',
        find: 'BYPASS.test(readable.bare) || shellForFiles',
        replace: 'BYPASS.test(readable.bare)',
        command: ['--test', 'test/local/batching-regex.test.mjs'],
        gate: 'a shell command that moves files is a bypass, whoever ran it',
    },
    {
        id: 'ptc-comment-dispatch-counted',
        what: 'a commented-out dispatch is counted as a call site, so a dispatch-free program earns a notice',
        file: 'lib/ptc/batching-guidance.js',
        find: "readable.bare.slice(match.index, match.index + 5) === 'tools'",
        replace: 'true',
        command: ['--test', 'test/local/batching-regex.test.mjs'],
        gate: 'a dispatch named inside a string is text, not a call site',
    },
    {
        id: 'pre-commit-scratch-gate-dropped',
        what: 'the scratch pattern stops matching, so a leftover probe can be committed again',
        file: '.githooks/pre-commit',
        find: "(\\.probe|\\.scratch)",
        replace: "(.probe-disabled|.scratch-disabled)",
        command: ['--test', 'test/local/pre-commit-hook.test.mjs'],
        gate: 'a scratch file cannot be committed, and the refusal names it',
    },
    {
        id: 'detect-wget-stdout-becomes-download',
        what: 'wget -qO- stops being recognised as stdout, so the documented pipe is refused',
        file: 'lib/download-guard/detect.js',
        find: "if (args.some(arg => arg === '-O-' || arg === '--output-document=-'",
        replace: "if (false && args.some(arg => arg === '-O-' || arg === '--output-document=-'",
        command: ['--test', 'test/local/download-detect.test.mjs'],
        gate: 'the documented stdout spellings stay allowed',
    },
    {
        id: "policy-missing-hit-loud",
        what: "an undefined hit falls through to the URL check, so a call that is not a download throws instead of running",
        file: "lib/download-guard/policy.js",
        find: "if (hit === undefined)",
        replace: "if (hit === null)",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "a call that is not a download is allowed and says nothing",
    },
    {
        id: "policy-template-need-not-name-url",
        what: "a template without {url} is rendered anyway, so the refusal shows a command that cannot identify the download",
        file: "lib/download-guard/policy.js",
        find: "if (!config.template.includes('{url}') || hit.url === undefined)",
        replace: "if (hit.url === undefined)",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "a forwarder that cannot name what to fetch is not offered",
    },
    {
        id: "policy-file-placeholder-ignored",
        what: "a template that needs the output name is rendered without one, so the operator gets a command with a hole in it",
        file: "lib/download-guard/policy.js",
        find: "if (config.template.includes('{file}') && hit.target === undefined)",
        replace: "if (false)",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "a template that asks for the output name gets no guess when the call named none",
    },
    {
        id: "policy-url-and-file-swapped",
        what: "the url and file placeholders are filled from each other, so the suggested command downloads the output name",
        file: "lib/download-guard/policy.js",
        find: "const value = key === 'url' ? hit.url : hit.target;",
        replace: "const value = key === 'url' ? hit.target : hit.url;",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "a configured forwarder refuses and names the rule, the output and the command",
    },
    {
        id: "policy-space-left-bare",
        what: "a value containing a space counts as a bare word, so the rendered command splits into two arguments",
        file: "lib/download-guard/policy.js",
        find: "if (/^[A-Za-z0-9_\\-./:=@%+,]+$/.test(value))",
        replace: "if (/^[A-Za-z0-9_\\-./:=@%+, ]+$/.test(value))",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "a URL that would split is quoted for a POSIX shell",
    },
    {
        id: "policy-pwsh-quotes-not-doubled",
        what: "a single quote inside a PowerShell literal closes it, so the suggested command can break out of its argument",
        file: "lib/download-guard/policy.js",
        find: "return `'${value.replaceAll(\"'\", \"''\")}'`;",
        replace: "return `'${value}'`;",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "the same URL is quoted in PowerShell syntax, where a quote doubles",
    },
    {
        id: "policy-posix-quote-unescaped",
        what: "a single quote inside a POSIX literal is not closed and reopened, so the rest of the URL reaches the shell unquoted",
        file: "lib/download-guard/policy.js",
        find: "return `'${value.replace(/'/g, `'\\\\''`)}'`;",
        replace: "return `'${value}'`;",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "a URL that would split is quoted for a POSIX shell",
    },
    {
        id: "policy-truncation-lowered",
        what: "the blocked command is cut at 24 characters, so a normal command is shown to the model as an ellipsis",
        file: "lib/download-guard/policy.js",
        find: "const shown = command.length > 240 ? `${command.slice(0, 240)}...` : command;",
        replace: "const shown = command.length > 24 ? `${command.slice(0, 24)}...` : command;",
        command: ['--test', "test/local/download-guard-policy.test.mjs"],
        gate: "a long blocked command is shortened, and a short one is not touched",
    },
    {
        id: "template-empty-not-trimmed",
        what: "a whitespace-only template is kept, so an unconfigured install resolves to a template that is not the inert state",
        file: "lib/config.js",
        find: "const template = typeof value === 'string' ? value.trim() : '';",
        replace: "const template = typeof value === 'string' ? value : '';",
        command: ['--test', "test/local/download-guard-template.test.mjs"],
        gate: "an absent or empty forwarder resolves to the inert state",
    },
    {
        id: "template-backslash-escapes-everywhere",
        what: "a backslash escapes inside single quotes too, so a template the shell reads as closed is rejected as unquoted",
        file: "lib/config.js",
        find: "if (char === '\\\\' && quote !== \"'\")",
        replace: "if (char === '\\\\' && quote !== '\"')",
        command: ['--test', "test/local/download-guard-template.test.mjs"],
        gate: "a backslash escapes only inside double quotes, and only there",
    },
    {
        id: "template-file-token-rejected",
        what: "a standalone {file} is refused as not standalone, so the documented output-name placeholder cannot be configured",
        file: "lib/config.js",
        find: "token !== '{url}' && token !== '{file}'",
        replace: "token !== '{url}'",
        command: ['--test', "test/local/download-guard-template.test.mjs"],
        gate: "a template that cannot name the URL is refused",
    },
    {
        id: "template-unbalanced-quote-accepted",
        what: "an unterminated quote is accepted, so half a command line is handed to the operator as if it were complete",
        file: "lib/config.js",
        find: "if (quote)",
        replace: "if (false)",
        command: ['--test', "test/local/download-guard-template.test.mjs"],
        gate: "an unbalanced quote is refused even when the placeholder itself is fine",
    },
    {
        id: "template-shell-allowlist-open",
        what: "any shell name is accepted, so the refusal is rendered in a syntax the operator's shell may not read",
        file: "lib/config.js",
        find: "if (shell !== undefined && shell !== 'bash' && shell !== 'pwsh')",
        replace: "if (false)",
        command: ['--test', "test/local/download-guard-template.test.mjs"],
        gate: "an unconfigured shell cannot be spelled as some other shell",
    },
    {
        id: "template-shell-always-carried",
        what: "an unconfigured shell is reported as bash, so a config that never set one looks like it did",
        file: "lib/config.js",
        find: "return { template, ...(shell === undefined ? {} : { shell }) };",
        replace: "return { template, shell: shell ?? 'bash' };",
        command: ['--test', "test/local/download-guard-template.test.mjs"],
        gate: "the template is trimmed and the shell is carried only when configured",
    },
    {
        id: 'panel-id-traversal-allowed',
        what: 'a session id may contain a path separator, so the capture can name a file outside its directory',
        file: 'lib/panel/config.js',
        find: '[A-Za-z0-9._-]{0,127}',
        replace: '[/A-Za-z0-9._-]{0,127}',
        command: ['--test', 'test/local/panel-paths.test.mjs'],
        gate: 'a session id is a file name only when it cannot leave the directory',
    },
    {
        id: 'panel-writes-into-dsh-home',
        what: 'a session running inside the harness home gets captured, writing into the directory the fork promised never to touch',
        file: 'lib/panel/config.js',
        find: 'if (within(root, dshHome(options.env)))',
        replace: 'if (false)',
        command: ['--test', 'test/local/panel-paths.test.mjs'],
        gate: 'a session running inside the harness home is not captured',
    },
    {
        id: 'panel-relative-cwd-accepted',
        what: 'a relative workspace is resolved against the process cwd, so the capture lands wherever the host happens to run',
        file: 'lib/panel/config.js',
        find: '!path.isAbsolute(cwd)',
        replace: 'false',
        command: ['--test', 'test/local/panel-paths.test.mjs'],
        gate: 'a relative workspace is refused',
    },
    {
        id: 'gc-symlink-owner-accepted',
        what: 'a symlink in the cache counts as this user own entry, so a reclaim can reach through it',
        file: 'lib/kernel/result-cache-gc.js',
        find: 'if (info.isSymbolicLink())',
        replace: 'if (false)',
        command: ['--test', 'test/local/result-cache-gc-win32-owner.test.mjs'],
        gate: 'a symlink is rejected there too',
    },
    {
        id: 'gc-uid-consulted-on-win32',
        what: 'the ownership check falls through to the uid rule on windows, so this user own cache is never reclaimed',
        file: 'lib/kernel/result-cache-gc.js',
        find: "if (platform === 'win32')",
        replace: 'if (false)',
        command: ['--test', 'test/local/result-cache-gc-win32-owner.test.mjs'],
        gate: 'the uid is not consulted on windows',
    },
    {
        id: 'gc-unknown-root-reclaimed',
        what: 'an unknown root stops being excluded from reclaim, so a directory the sweep could not account for becomes deletable',
        file: 'lib/kernel/result-cache-gc.js',
        find: "if (inspection.state === 'unknown')",
        replace: 'if (false)',
        command: ['--test', 'test/local/result-cache-gc-unknown-entry.test.mjs'],
        gate: 'one unrecognised entry makes the whole root unknown, and it is not removed',
    },
    {
        id: 'gc-root-budget-off-by-one',
        what: 'the pass removes one root past the configured bound, so a tight budget still deletes more than asked',
        file: 'lib/kernel/result-cache-gc.js',
        find: 'if (outcome.removed >= options.maxRoots) {',
        replace: 'if (outcome.removed > options.maxRoots) {',
        command: ['--test', 'test/local/result-cache-gc-lock.test.mjs'],
        gate: 'L27 the root bound still ends the pass',
    },
    {
        id: 'gc-foreign-name-treated-as-ours',
        what: 'a directory whose name the sweep does not recognise is treated as a cache root, so a foreign directory becomes settlable',
        file: 'lib/kernel/result-cache-gc.js',
        find: 'if (!RESULT_CACHE_ROOT_NAME.test(base) && !SHARD_NAME.test(base))',
        replace: 'if (false)',
        command: ['--test', 'test/local/result-cache-pending-settle.test.mjs'],
        gate: 'a granted temp directory is foreign, not a cache root',
    },
    {
        id: 'wsl-cross-distro-accepted',
        what: 'a path from another distro is translated as if it belonged to ours, so an operation lands in the wrong root',
        file: 'lib/execution/wsl-paths.js',
        find: 'unc.distro.toLowerCase() === distro.toLowerCase() ? unc.file : undefined',
        replace: 'unc.file',
        command: ['--test', 'test/local/wsl-paths.test.mjs'],
        gate: 'a path is only translated for the distro that owns it',
    },

    {
        id: 'wsl-wrap-skips-validation',
        what: 'a cursor is wrapped without checking that it can be read back, so an unreadable one is handed out',
        file: 'lib/execution/wsl-paths.js',
        find: 'if (!unwrapCursor(wrapped, identity))',
        replace: 'if (false)',
        command: ['--test', 'test/local/wsl-paths.test.mjs'],
        gate: 'an overlong or malformed cursor is refused rather than parsed',
    },
    {
        id: 'wsl-read-opt-in-ignored',
        what: 'the bridge runs without the operator turning WSL reads on, so every Windows read is silently routed through a Linux payload',
        file: 'lib/execution/wsl-worker.js',
        find: "if (env.DSH_OPS_WSL_READS !== '1')",
        replace: "if (false)",
        command: ['--test', 'test/local/wsl-worker-guards.test.mjs'],
        gate: 'a refused call never reaches the subprocess at all',
    },
    {
        id: 'wsl-windows-cursor-replayed',
        what: 'a Windows-held cursor is replayed against the Linux backend, so the continuation reads from a result the other side never produced',
        file: 'lib/execution/wsl-worker.js',
        find: "if (continuation !== undefined && !pinned)",
        replace: "if (false)",
        command: ['--test', 'test/local/wsl-worker-guards.test.mjs'],
        gate: 'a refused call never reaches the subprocess at all',
    },
    {
        id: 'wsl-explicit-worker-bridged',
        what: 'a worker selected by config or environment is routed through WSL instead of being used as chosen',
        file: 'lib/execution/wsl-worker.js',
        find: "config?.binaryPath !== undefined ||",
        replace: "false ||",
        command: ['--test', 'test/local/wsl-worker-guards.test.mjs'],
        gate: 'a refused call never reaches the subprocess at all',
    },
    {
        id: 'wsl-foreign-file-bridged',
        what: 'a binary that is not the packaged worker is bridged, so the payload verified is not the payload described by the caller path',
        file: 'lib/execution/wsl-worker.js',
        find: "|| path.resolve(file).toLowerCase() !== packaged.toLowerCase())",
        replace: "|| false)",
        command: ['--test', 'test/local/wsl-worker-guards.test.mjs'],
        gate: 'a refused call never reaches the subprocess at all',
    },
    {
        id: 'wsl-cross-distro-target-accepted',
        what: 'a target in another distribution is translated into this one, so the read lands in the wrong root',
        file: 'lib/execution/wsl-worker.js',
        find: "targets.some(target => wslPath(target)?.distro.toLowerCase() !== root.distro.toLowerCase())",
        replace: "false",
        command: ['--test', 'test/local/wsl-worker-guards.test.mjs'],
        gate: 'a refused call never reaches the subprocess at all',
    },
    {
        id: 'wsl-deny-root-unmapped-accepted',
        what: 'a deny root that cannot be mapped is dropped, so a path the caller forbade becomes readable',
        file: 'lib/execution/wsl-worker.js',
        find: "!windowsDrive(value) && wslPath(value)?.distro.toLowerCase() !== root.distro.toLowerCase()",
        replace: "false",
        command: ['--test', 'test/local/wsl-worker-guards.test.mjs'],
        gate: 'a refused call never reaches the subprocess at all',
    },
    {
        id: 'parent-smoke-alive-counts-as-proof',
        what: 'a parent that stayed up but never answered a frame is recorded as proof',
        file: 'lib/execution/parent-smoke.js',
        find: 'record.ok = record.alive === true && record.frameOk === true;',
        replace: 'record.ok = record.alive === true || record.frameOk === true;',
        command: ['--test', 'test/local/parent-smoke.test.mjs'],
        gate: 'a live parent that never answers a frame is not proof',
    },
    {
        id: 'parent-smoke-shell-left-running',
        what: 'the probed shell is never ended, so every mount leaves a process behind',
        file: 'lib/execution/parent-smoke.js',
        find: 'handle.kill?.();',
        replace: 'void 0;',
        command: ['--test', 'test/local/parent-smoke.test.mjs'],
        gate: 'a live parent that never answers a frame is not proof',
    },
    {
        id: 'parent-smoke-unwritable-accepted',
        what: 'a handle with no writable stdin is driven anyway, so the frame is written into nothing',
        file: 'lib/execution/parent-smoke.js',
        find: 'if (!pipes.stdin || !pipes.stdout) {',
        replace: 'if (!pipes.stdout) {',
        command: ['--test', 'test/local/parent-smoke.test.mjs'],
        gate: 'a handle that cannot be written to says so instead of being driven',
    },
    {
        id: "read-files-nul-path-accepted",
        what: "a path containing a NUL byte is handed to the kernel instead of being refused",
        file: "lib/execution/read-files.js",
        find: "input.path.length === 0 || input.path.includes('\\0')",
        replace: "input.path.length === 0",
        command: ['--test', "test/local/read-files-contract.test.mjs"],
        gate: "a NUL byte in a path is refused before the kernel sees it",
    },
    {
        id: "read-files-empty-path-accepted",
        what: "an empty path in the array resolves to the working directory instead of being refused",
        file: "lib/execution/read-files.js",
        find: "typeof input.path !== 'string' || input.path.length === 0 || input.path.includes('\\0')",
        replace: "typeof input.path !== 'string' || input.path.includes('\\0')",
        command: ['--test', "test/local/read-files-contract.test.mjs"],
        gate: "the refusal names the position it found, not the first one",
    },
    {
        id: "read-files-error-index-fixed",
        what: "the refusal always blames the first range, so a later bad range points at the wrong line",
        file: "lib/execution/read-files.js",
        find: "`files[${index}].path must be a non-empty path.`",
        replace: "`files[0].path must be a non-empty path.`",
        command: ['--test', "test/local/read-files-contract.test.mjs"],
        gate: "the refusal names the position it found, not the first one",
    },
    {
        id: "batch-overlap-case-sensitive",
        what: "operands are compared with their case, so A.txt and a.txt no longer collide",
        file: "lib/execution/batch-advice.js",
        find: "const left = a.toLowerCase(), right = b.toLowerCase();",
        replace: "const left = a, right = b;",
        command: ['--test', "test/local/batch-overlap-advice.test.mjs"],
        gate: "overlap is case-insensitive, like the worker preflight",
    },
    {
        id: "batch-protected-path-ignored",
        what: "a protected path is reported as an ordinary repeat, or not at all",
        file: "lib/execution/batch-advice.js",
        find: "const guardedHit = guarded.find(entry => overlaps(path, entry));",
        replace: "const guardedHit = guarded.find(() => false);",
        command: ['--test', "test/local/batch-overlap-advice.test.mjs"],
        gate: "a protected path is named as protected, not as a repeat",
    },
    {
        id: "batch-repeat-not-recorded",
        what: "operands are not remembered, so a dependent pair is called disjoint",
        file: "lib/execution/batch-advice.js",
        find: "touched.push({ path, index, summary: summary(operation) });",
        replace: "touched.push({ path: '', index, summary: summary(operation) });",
        command: ['--test', "test/local/batch-overlap-advice.test.mjs"],
        gate: "a repeated destination is named with both operations",
    },
    {
        id: "batch-advice-attached-when-unexplainable",
        what: "the generic refusal is decorated even when no operand can be named, appending \"undefined\"",
        file: "lib/execution/batch-advice.js",
        find: "if (description === undefined)",
        replace: "if (false)",
        command: ['--test', "test/local/batch-overlap-advice.test.mjs"],
        gate: "other failures and unexplainable refusals pass through untouched",
    },
];

/**
 * Entries whose command names more than one test file. runCommand only ever passes rest[0],
 * so a second `--test` is dropped and the entry then reports `survived` for an assertion that
 * lives in the file nobody ran. Exported so the rule itself can be tested (2026-12-27).
 */
export function oneFileViolations(entries) {
    return entries
        .filter((item) => Array.isArray(item.command) && item.command[0] === '--test' && item.command.length !== 2)
        .map((item) => item.id);
}

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

function runCommand(args) {
    const [first, ...rest] = args;
    const argv = first === '--test' ? ['--test', rest[0]] : [first, ...rest];
    const result = spawnSync(process.execPath, argv, {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
            ...process.env, TEMP: TMP, TMP,
            DSH_HOME: TEST_HOME,
            DSH_OPS_SPAWN_TRACE_MARKER: path.join(TEST_HOME, 'no-trace.on'),
        },
        timeout: 600000,
    });
    return { status: result.status, output: (result.stdout ?? '') + (result.stderr ?? '') };
}

function gitClean() {
    const result = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
    if (result.status !== 0)
        return undefined;
    return result.stdout.trim() === '';
}

function firstFailureLine(output) {
    const lines = output.split('\n').map((row) => row.trim()).filter((row) => row !== '');
    // A failure line, never a passing one: the passing lines of the same run say nothing about the mutation.
    return lines.find((row) => /^(✖|not ok)/u.test(row))
        ?? lines.find((row) => /STALE|drift|mismatch|Error:|cannot |failed/u.test(row) && !/^✔/u.test(row));
}

async function main() {
    const args = process.argv.slice(2);
    if (args.includes('--list')) {
        for (const item of MUTATIONS)
            console.log(item.id.padEnd(22) + ' ' + item.what);
        return 0;
    }
    const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined;
    const chosen = only === undefined ? MUTATIONS : MUTATIONS.filter((item) => item.id === only);
    if (chosen.length === 0) {
        console.error('mutate-gates: no mutation matches --only ' + only);
        return 2;
    }
    if (gitClean() === false) {
        console.error('mutate-gates: the working tree is dirty; commit or stash first so a failed restore is visible');
        return 2;
    }
    mkdirSync(TMP, { recursive: true });
    mkdirSync(BACKUP_DIR, { recursive: true });
    // One mutation runs one test file: runCommand only ever passes rest[0], so a second
    // `--test` used to be dropped silently and the entry then reported `survived` for
    // an assertion that lived in the file nobody ran (2026-12-27).
    const manyFiles = oneFileViolations(chosen);
    if (manyFiles.length > 0) {
        console.error('mutate-gates: ' + manyFiles.join(', ') + ' name more than one test file; one mutation runs exactly one, and a second --test would be dropped silently');
        return 2;
    }
    const results = [];
    for (const item of chosen) {
        if (item.skipOn !== undefined && eval(item.skipOn)) {
            results.push({ id: item.id, outcome: 'skipped', detail: item.skipOn });
            continue;
        }
        const file = path.join(ROOT, item.file);
        if (!existsSync(file)) {
            results.push({ id: item.id, outcome: 'harness-error', detail: 'missing ' + item.file });
            continue;
        }
        const original = readFileSync(file, 'utf8');
        const originalSha = sha(file);
        copyFileSync(file, path.join(BACKUP_DIR, item.id + '-' + path.basename(item.file)));
        let outcome = 'survived';
        let detail = '';
        // A catch is only attributed when the gate text this entry names appears in the failing
        // output. Otherwise the suite went red for some other reason, and the label is a hope.
        let labeled = true;
        try {
            let next = null;
            if (item.find === undefined) {
                next = original + (item.append ?? '');
            }
            else {
                const hits = countAnchor(original, item.find);
                // A missing anchor is not a caught mutation: the file it names drifted, so this
                // entry stopped testing anything. Continuing here used to skip the push below, which
                // dropped the entry from the results entirely and let the run exit 0 with a mutation
                // that never executed (export-budget, 2026-12-15). Report it as a harness error.
                if (hits !== 1) {
                    outcome = 'harness-error';
                    detail = 'anchor occurs ' + hits + ' times in ' + item.file;
                }
                else
                    next = replaceAnchor(original, item.find, item.replace).text;
            }
            if (next !== null) {
                writeFileSync(file, next);
                const gate = runCommand(item.command);
                const wanted = item.exit;
                if (gate.status === 0) {
                    detail = 'the gate passed on broken input';
                }
                else if (wanted !== undefined && gate.status !== wanted) {
                    // Some gates use exit 2 for "I cannot check this here", which is not a catch:
                    // a machine without the thing being checked would otherwise report a red it
                    // never made. Such an entry names the exit its refusal uses.
                    outcome = 'harness-error';
                    detail = 'the gate exited ' + gate.status + ' instead of ' + wanted + ' (refused to check?)';
                }
                else {
                    outcome = 'caught';
                    detail = firstFailureLine(gate.output) ?? 'exit ' + gate.status;
                    labeled = typeof item.gate !== 'string' || item.gate.trim() === '' || gate.output.includes(item.gate);
                    if (!labeled)
                        detail = '(unlabeled) ' + detail;
                }
            }
        }
        finally {
            writeFileSync(file, original);
            if (sha(file) !== originalSha) {
                outcome = 'harness-error';
                detail = 'restore mismatch; backup kept at ' + BACKUP_DIR;
            }
        }
        results.push({ id: item.id, outcome, detail, gate: item.gate, labeled });
    }
    const caught = results.filter((row) => row.outcome === 'caught').length;
    const survived = results.filter((row) => row.outcome === 'survived').length;
    const broken = results.filter((row) => row.outcome === 'harness-error').length;
    const skipped = results.filter((row) => row.outcome === 'skipped').length;
    console.log('');
    console.log('id                     outcome        detail');
    for (const row of results)
        console.log(String(row.id).padEnd(22) + ' ' + row.outcome.padEnd(14) + ' ' + String(row.detail ?? ''));
    console.log('');
    const unlabeled = results.filter((row) => row.outcome === 'caught' && row.labeled === false).length;
    console.log('caught ' + caught + ', survived ' + survived + ', harness-error ' + broken + ', skipped ' + skipped);
    if (unlabeled > 0) {
        // Informational: the run is still green, but these labels do not name the assertion that
        // fired, so the entry cannot be used to argue which behaviour is pinned.
        console.log('unlabeled ' + unlabeled + ' of ' + caught + ' caught: the named gate text was not in the failing output');
    }
    if (gitClean() === false) {
        console.error('mutate-gates: the tree is dirty after the run; backups are in ' + BACKUP_DIR);
        return 2;
    }
    if (broken > 0)
        return 2;
    return survived > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)))
    main().then((code) => process.exit(code), (error) => { console.error('mutate-gates: ' + (error?.stack ?? String(error))); process.exit(2); });
