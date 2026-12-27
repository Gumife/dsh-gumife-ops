/**
 * The layer declarations and invariants this repository asserts about itself.
 *
 * A directory name here is a topic, not a layer. lib/projection and lib/publication import each
 * other, and 26 root files are imported by everything while importing most subdirectories, so
 * any rule derived from the directory tree would describe a shape the code does not have. Layers
 * are therefore derived from one measured quantity — the depth of a file inside the import DAG —
 * and the bands below turn a depth into a name. Depth is stable; directory names are not.
 *
 * The invariants live here because they are the part that can rot silently.
 */

/** Depth band -> layer name. A file with no outgoing edge to another lib file has depth 0. */
export const LAYER_BANDS = [
    { maxDepth: 0, name: 'foundation', title: 'Foundation — imports nothing from lib/' },
    { maxDepth: 2, name: 'primitives', title: 'Primitives — builds only on foundation' },
    { maxDepth: 5, name: 'domain', title: 'Domain — feature logic over primitives' },
    { maxDepth: Number.POSITIVE_INFINITY, name: 'surface', title: 'Surface — entry points and adapters' },
];

/**
 * How many lib/ files each hub may import, frozen at the measured value.
 *
 * These files are imported by most of the plugin, so every edge they add is paid by every
 * consumer of the hub. A ceiling that is one higher than today is the whole point: adding a
 * dependency to a hub is a deliberate act that must raise this number in the same commit, and
 * silently widening a hub fails the contract. Measured against commit 2171a4bb.
 *
 * Note the two hubs that are NOT leaves: policy.js imports capabilities/registry.js and
 * config.js imports four files. They were assumed to be leaves once and the assumption was
 * wrong, which is exactly the kind of claim this table replaces with a number.
 */
export const HUB_CEILINGS = {
    'policy.js': 1,
    'paths.js': 0,
    'capabilities/registry.js': 6,
    'publication/publication-ledger.js': 1,
    'shells/types.js': 0,
    'adapter/dsh/root.js': 0,
    'local/profile.js': 0,
    'settings/legacy.js': 1,
    'config.js': 4,
    'lifecycle/contain.js': 0,
    'execution/protocol.js': 1,
    'adapter/dsh/host.js': 1,
    'publication/reentry.js': 2,
    'settings/schema.js': 0,
    'config-error.js': 0,
};

/**
 * Every module that exports `apply` is a plugin: lib/index.js is the package root the host
 * loads, and lib/index.js:84 registers the rest through host.plugin(module), which addresses each
 * one by module.name. An apply-capable module without a name therefore cannot be mounted, and
 * the host would report nothing useful about why.
 */
export const APPLY_EXPORT = 'apply';

/** Artifacts a build step produces. Scanned (so the map is complete) but never a layer rule input. */
export const GENERATED = [
    { path: 'client.js', generator: 'bin/build-client.mjs', check: 'bin/check-client.mjs' },
];

/** Directories the scanner refuses to walk, with the reason shown in every report. */
export const EXCLUDED = [
    { path: 'native/target', reason: 'Cargo build output, hundreds of MB, no JS' },
    { path: 'runtime', reason: 'staged native payloads, binaries only' },
    { path: 'node_modules', reason: 'dependencies, not this repository\'s sources' },
    { path: '.git', reason: 'object database' },
    { path: '.scratch', reason: 'temporary probes, never sources' },
];

/** Depth -> layer name. */
export function layerOf(depth) {
    if (!Number.isFinite(depth) || depth < 0) return 'unknown';
    for (const band of LAYER_BANDS) if (depth <= band.maxDepth) return band.name;
    return 'surface';
}
