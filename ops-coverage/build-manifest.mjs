import path from 'node:path';
import { pathToFileURL } from 'node:url';
const WS_OPS = import.meta.dirname;
const WS_REPO = path.resolve(WS_OPS, '..');

/** Build the coverage manifest: one row per lib/*.js file, with its audited status. */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LIB = `${WS_REPO}/lib`;
const OUT = `${WS_OPS}/manifest.csv`;

const CLOSED = ['execution','cli','adapter','presets','consumer','panel','discovery','integration','shells','settings','projections','client','components','tui','disk'];

const EXCEPTIONS = {
  'publication/deferred.js': ['read', 'read all 73 lines: required-accessor teardown probe, frame-prefixed note within the 120-char clip'],
  'publication/presentation.js': ['read', 'read all 93 lines: AsyncLocalStorage probe depth, PTC text test, revisionMemo completed-only'],
  'publication/scope-owner.js': ['read', 'read all 158 lines: shared runtime refcount/identity, one retry after owner unload, soleHolder cancel'],
  'publication/providers.js': ['read', 'read all 160 lines: chosen-by-priority refresh, publish/withdraw ordering, ready() race, teardown aggregation'],
  'authority-paths.js': ['read', 'read all 137 lines: anchoredPath, symlink-refusing grants, set-compared authority'],
  'policy.js': ['read', 'read all 104 lines: routing table rendering, ladder levels, host-shell refusal'],
  'workspace-preparation.js': ['read', 'read all 183 lines: reparse refusal, PSModulePath scrub, failure classification'],
  'official-tool-hiding.js': ['read', 'read all 311 lines: bounded denial, plan/guard/assemble gates, collapsed-scope exception'],
  'session-shells.js': ['read', 'read all 558 lines: workdir anchoring, publish/admit/clear, single-flight reconcile, attach/detach'],
  'profile-install.js': ['read', 'read all 205 lines: CLI preflight, cmd quoting refusals, status via profile manifest, install/remove delegation'],
  'client.js': ['partial', 'generated: 1480 lines baked from the 11 lib/client sources by bin/build-client.mjs; each source was read, npm run check:client proves the bundle matches their import maps and exports, and this file was not read line by line'],
  'session-temp.js': ['read', 'read all 62 lines: session-derived dirs, write fence beside spill dir, lazy 0700 create'],
  'lifecycle/invocations.js': ['read', 'read all 60 lines: cooperative cancel, owned deadline, register-before-user-code'],
  'teardown.js': ['read', 'read all 53 lines: per-callback isolation, snapshot the disposer iterable'],
  'kernel/tool-usage.js': ['read', 'read all 273 lines: digest repeat key, status normalization, rotation, three-state aggregation'],
  'bash-runtime-failure.js': ['read', 'read all 148 lines: eight staged remedies, duck-typed code, three message shapes'],
  'ptc/missing-api.js': ['read', 'read all 175 lines: replaced names, program load scan, three exactly-named notices'],
  'rust.js': ['read', 'read all 154 lines: cargo candidates, version probe, release build streaming'],
  'kernel/call-budget.js': ['read', 'read all 78 lines: FIFO lanes, per-permit idempotent release, waiter abort race'],
  'kernel/errors.js': ['read', 'read all 85 lines: 44-code table, effects-dominate retry advice, the EXIT_CODE exception'],
  'credential-policy.js': ['read', 'read all 293 lines: suffixes, names, canonical cache fingerprint, memoized roots, refusal'],
  'download-guard/detect.js': ['read', 'read all 285 lines: sub-command split, flag parsing, per-downloader rules, conservative bail-out'],
  'download-guard/policy.js': ['read', 'read all 88 lines: forwarder rendering and the five allow exits before deny'],
  'bash-ipc-lifecycle.js': ['read', 'read all 250 lines: lstat link checks, bounded lock with owner probe, leases, idle rule'],
  'bash-pe.js': ['read', 'read all 48 lines: strict PE parse, in-place import rename, proxy .def generation'],
  'bash-ipc.js': ['read', 'read all 805 lines: sweep child, tree digests, identity, quarantine, reclaim, confinedBash verify'],
  'paths.js': ['read', 'read all 30 lines: package root, dshHome with trim fallback, index cache path'],
  'lifecycle/contain.js': ['read', 'read all 27 lines: listener containment and why neither lifecycle event may throw'],
  'compat/alias.js': ['read', 'read all 19 lines: seven 0.4.0 renames, dedupe after rename'],
  'result-budget.js': ['read', 'read all 16 lines: the one home for inline/tail/stream budgets'],
  'official-tool-catalog.js': ['read', 'read all 12 lines: reviewed replacements only, mapped to public names'],
  'capabilities/profiles.js': ['read', 'read all 11 lines: resident trio and the fixed disagreement note'],
  'config-error.js': ['read', 'read all 7 lines: the public configuration error identity'],
  'capabilities/replacements.js': ['read', 'read all 4 lines: read/glob/grep replacement table'],
  'capabilities/types.js': ['read', 'all 1 line: a types-only module'],
  'kernel/outcome.js': ['read', 'all 1 line: a types-only module'],
  'niubash/runtime.js': ['read', 'read all 213 lines: payload selection, prepared version publish, runtime env'],
  'niubash/prepared-cache.js': ['read', 'read all 80 lines: version retirement and reclaim'],
  'niubash/faces.js': ['read', 'read all 17 lines: the face table and its digest'],
  'niubash/seal.js': ['read', 'read all 38 lines: legacy sealed-payload cleanup'],
  'prompt-injection/index.js': ['read', 'read all 158 lines: section registration, step-tail batches, lifetime'],
  'prompt-injection/types.js': ['read', 'read all 11 lines: the provider error type'],
  'legacy/host.js': ['read', 'read all 169 lines: host shell denial, native file mount, component assembly'],
  'capabilities/arguments.js': ['read', 'read all 25 lines: null and empty-optional dropping only'],
  'capabilities/discovery.js': ['read', 'read all 34 lines: search terms, parameters, output'],
  'capabilities/ptc.js': ['read', 'read all 34 lines: batch and result parameters plus descriptions'],
  'capabilities/result.js': ['read', 'read all 26 lines: the storage reference and result page parameters'],
  'capabilities/sdk.js': ['read', 'read all 15 lines: the SDK loader capability'],
  'capabilities/file.js': ['read', 'read all 131 lines: parameters, output schemas, descriptions'],
  'capabilities/documents.js': ['read', 'read all 57 lines: document parameters, facts and per-format output'],
  'projections/canonical-output.js': ['read', 'read all 37 lines: outcome envelope adaptation'],
  'projections/native/contract.js': ['read', 'read all 18 lines: the native definition shape'],
  'capabilities/registry.js': ['read', 'read all 85 lines: derived capability table'],
  'local/profile.js': ['read', 'read all 141 lines: the fork seam and exposed-switch filter'],
  'publication/reentry.js': ['read', 'read all 299 lines: shared refusal queue, backoff, lease state verdicts'],
  'publication/native.js': ['read', 'read all 240 lines: native publication, shared file leases, ownership reconcile'],
  'publication/publication-ledger.js': ['read', 'read all 163 lines: closed record shape, bounded failures, one rotation'],
  'publication/ownership.js': ['read', 'read to the last line'],
  'publication/change-batch.js': ['read', 'read to the last line'],
  'publication/changes.js': ['read', 'read to the last line'],
  'publication/surface.js': ['read', 'read to the last line'],
  'publication/identity.js': ['read', 'read to the last line'],
  'publication/admission.js': ['read', 'read to the last line'],
  'publication/result-admission.js': ['read', 'read to the last line'],
  'review/snapshot.js': ['read', 'read all 144 lines: gh queries, risks, issues, merge verdicts, partial rule, 64 KiB render cap'],
  'review/merge.js': ['read', 'read all 50 lines: isolated bare probe over alternates and the six isolation switches'],
  'review/process.js': ['read', 'read all 14 lines: execFile bound and the GIT_* scrubber'],
  'review/cli.js': ['read', 'read all 18 lines: parseArgs surface and exit code'],
  'kernel/result-cache-gc.js': ['read', 'read all 622 lines: inspection, decision, sweep and pending settlement'],
  'kernel/result-cleanup-registry.js': ['read', 'read all 349 lines: keys, live/owned sets, record write and parse, narrow validation'],
  'kernel/result-storage.js': ['read', 'read all 222 lines: windows cache location, posix private leaf, purge authority, three verify-before-use points'],
  'kernel/result-lifecycle.js': ['read', 'read all 222 lines: live guard, nonce per session object, deferred retry, bounded expiry batches'],
  'publication/registrar.js': ['read', 'read all 445 lines: view memo, acquire routing, grant veto, lease rotation, close'],
  'publication/ptc.js': ['read', 'read all 905 lines: load/unload, lease rotation, batching guidance, attach/detach'],
  'publication/replacements.js': ['read', 'read all 668 lines: fail-open latch, restriction targets, reconcile, prompt sections'],
  'client/locales.js': ['read', 'read all 182 lines; en/zh key parity verified 132/132'],
  'client/runtime.js': ['read', 'read all 105 lines: mount, preview, execute, cancel'],
  'permissions.js': ['read', 'all 41 lines: mode table, denial normalisation, credential fence'],
  'shells.js': ['read', 'barrel, 31 lines; states the three package invariants'],
  'paths.js': ['read', 'all 30 lines: package root, dshHome empty-string fallback, index cache path'],
  'result-budget.js': ['read', 'all 17 lines: the three numbers that used to live in three files'],
  'config-error.js': ['read', '7 lines, error identity only'],
  'lifecycle/contain.js': ['read', 'all 27 lines: why a host lifecycle listener must never reject'],
  'compat/alias.js': ['read', 'all 19 lines: the 0.4.0 rename table'],
  'official-tool-catalog.js': ['read', 'all 12 lines: derived from the reviewed replacement map'],
  'official-tool-config.js': ['read', 'all 33 lines: legacy hiding keys rejected, ops aliases refused'],
  'capabilities/profiles.js': ['read', 'all 11 lines: the single authority for resident file tools'],
  'capabilities/replacements.js': ['read', '4 lines: read, glob and grep are the only reviewed replacements'],
  'capabilities/types.js': ['read', '1 line, empty export'],
  'kernel/outcome.js': ['read', '1 line, empty export, consumed by declarations only'],
  'kernel/presentation-outcome.js': ['read', 'all 37 lines: whitelist of counters and flags that may leave'],
  'ptc/batching-guidance.js': ['read', 'full 692-line pass'],
  'ptc/tool-index.js': ['read', 'full 155-line pass'],
  'ptc/latch-log.js': ['read', 'full 96-line pass'],
  'ptc/compression-fold.js': ['read', 'full 83-line pass'],
  'ptc/ownership.js': ['read', '2 lines'],
  'ptc/disclosure.js': ['read', 'read all 29 lines'],
  'ptc/budget.js': ['read', 'read all 27 lines'],
  'ptc/standing-guidance.js': ['read', 'read all 32 lines'],
  'ptc/config.js': ['read', 'read all 56 lines'],
  'ptc/lesson-latch.js': ['read', 'read all 35 lines'],
  'ptc/shell-file-work.js': ['read', 'read all 93 lines'],
  'ptc/quote-check.js': ['read', 'read all 256 lines: span extraction, bare-name exemption, per-segment comparison, post-execute block'],
  'official-tool-hiding.js': ['read', 'read all 311 lines: readiness/maskable plans, surface snapshot guard, guard waterfall, assemble verification, collapse handling'],
  'index.js': ['read', 'read all 177 lines: merged resolution before any mount, ConfigError notice, host floor, per-feature mount, hot-row adoption'],
  'config-updates.js': ['read', 'read all 244 lines: three version steps, deferred editor.edit from the authoritative current, never EntryTree.write'],
  'config.js': ['read', 'read all 337 lines: no-echo describe, legacy keys validated then dropped, download-guard template rules, resultCache limits'],
  'permissions.js': ['read', 'read all 41 lines: permissionError wording and native-denial normalization'],
  'shells.js': ['read', 'read all 31 lines: a barrel plus the invariants it promises'],
  'paths.js': ['read', 'read all 30 lines: dshHome is the one place an empty DSH_HOME is refused'],
  'disk-config.js': ['read', 'read all 77 lines: the disk schema and its bounds'],
};

const lineCount = (p) => String(readFileSync(p, 'utf8')).split('\n').length - 1;
const files = [];
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.js')) files.push(p.slice(LIB.length + 1).replaceAll('\\', '/'));
  }
};
walk(LIB);
files.sort();

/**
 * A row that is already in the file belongs to whoever wrote it. The generator refreshes the line
 * count and adds rows for paths it has never seen; it does not rewrite a status or a basis someone
 * asserted. It used to, so regenerating replaced the evidence text with a default and a basis that
 * named a removed feature looked freshly generated (2026-12-30).
 */
const prior = new Map();
if (existsSync(OUT)) {
  for (const line of readFileSync(OUT, 'utf8').split('\n').slice(1)) {
    if (line.trim() === '') continue;
    const cells = line.split(',');
    prior.set(cells[0], { status: cells[2], basis: cells.slice(3).join(',') });
  }
}
const rows = ['path,lines,status,basis'];
for (const rel of files) {
  const seen = prior.get(rel);
  const known = EXCEPTIONS[rel];
  const top = rel.includes('/') ? rel.split('/')[0] : '(root)';
  const closed = CLOSED.includes(top);
  const status = seen === undefined ? (known ? known[0] : closed ? 'read' : 'unread') : seen.status;
  const basis = seen === undefined ? (known ? known[1] : closed ? 'directory closed file by file' : 'not yet audited') : seen.basis;
  rows.push([rel, lineCount(join(LIB, rel)), status, basis].join(','));
}
writeFileSync(OUT, rows.join('\n') + '\n');
console.log('rows', rows.length - 1);