/**
 * The Rust side of the plugin, read from the manifests themselves.
 *
 * There is no TOML library in this repository and no wish to add one, so this reads the two
 * constructs that carry dependency truth — the `name` under `[package]` and `path` values under
 * a dependencies table — and ignores every other key. A hand-rolled reader is acceptable here
 * exactly because it fails loudly: a manifest whose name cannot be found is reported, not
 * skipped, and a path dependency that leads nowhere keeps its edge as `unresolved`.
 */
import fs from 'node:fs';
import path from 'node:path';

/** Manifests outside `crates/` that the workspace also builds. */
const EXTRA_MANIFEST_DIRS = ['windows-metadata', 'darwin-metadata'];

function readManifests(nativeRoot) {
    const found = [];
    const push = (dir) => {
        const manifest = path.join(dir, 'Cargo.toml');
        if (fs.existsSync(manifest)) found.push(manifest);
    };
    push(nativeRoot);
    for (const dir of EXTRA_MANIFEST_DIRS) push(path.join(nativeRoot, dir));
    const cratesDir = path.join(nativeRoot, 'crates');
    if (fs.existsSync(cratesDir)) {
        for (const entry of fs.readdirSync(cratesDir, { withFileTypes: true })) {
            if (entry.isDirectory()) push(path.join(cratesDir, entry.name));
        }
    }
    return found.sort();
}

/**
 * Parse one manifest into { name, version, bins, pathDeps }. Only `[package]`, `[[bin]]` and the
 * three dependency tables are read; a section header switches the meaning of the following keys.
 */
export function parseManifest(text) {
    let section = '';
    const name = [];
    const version = [];
    const bins = [];
    const pathDeps = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const header = /^\[([^\]]+)\]$/.exec(line);
        if (header) {
            section = header[1].trim();
            continue;
        }
        const assign = /^([A-Za-z0-9_."'-]+)\s*=\s*(.*)$/.exec(line);
        if (!assign) continue;
        const key = assign[1].replace(/^"|"$/g, '');
        const value = assign[2];
        if (section === 'package') {
            if (key === 'name') name.push(value.replace(/^"|"$/g, ''));
            if (key === 'version') version.push(value.replace(/^"|"$/g, ''));
            continue;
        }
        if (section === 'bin' || section.startsWith('bin.')) {
            if (key === 'name') bins.push(value.replace(/^"|"$/g, ''));
            continue;
        }
        if (section === 'dependencies' || section === 'build-dependencies' || section === 'dev-dependencies'
            || /\.dependencies$/.test(section) || /^target\..*\.dependencies$/.test(section)) {
            const depPath = /path\s*=\s*"([^"]+)"/.exec(value);
            if (depPath) pathDeps.push({ name: key, path: depPath[1], table: section });
        }
    }
    return { name: name[0] ?? null, version: version[0] ?? null, bins, pathDeps };
}

/** Build the crate graph for `<repo>/native`. Unknown names and dangling paths are reported. */
export function buildRustGraph(repoRoot) {
    const nativeRoot = path.join(repoRoot, 'native');
    const exclusions = [
        { path: 'native/target', reason: 'Cargo build output' },
    ];
    if (!fs.existsSync(nativeRoot)) {
        return { nativeRoot: 'native', crates: [], edges: [], problems: ['native/ does not exist'], excluded: exclusions };
    }
    const manifests = readManifests(nativeRoot);
    const crates = [];
    const problems = [];
    const byDir = new Map();
    for (const manifest of manifests) {
        const dir = path.dirname(manifest);
        const parsed = parseManifest(fs.readFileSync(manifest, 'utf8'));
        const rel = path.relative(repoRoot, dir).split(path.sep).join('/');
        if (!parsed.name) problems.push('manifest without a package name: ' + rel + '/Cargo.toml');
        const crate = {
            id: parsed.name ?? rel,
            version: parsed.version,
            dir: rel,
            bins: parsed.bins.slice().sort(),
        };
        crates.push(crate);
        byDir.set(path.resolve(dir), crate);
    }
    const edges = [];
    for (const manifest of manifests) {
        const dir = path.dirname(manifest);
        const parsed = parseManifest(fs.readFileSync(manifest, 'utf8'));
        const from = byDir.get(path.resolve(dir));
        if (!from) continue;
        for (const dep of parsed.pathDeps) {
            const target = byDir.get(path.resolve(dir, dep.path));
            if (!target) {
                problems.push('unresolved path dependency: ' + from.id + ' -> ' + dep.path);
                edges.push({ from: from.id, to: 'unresolved:' + dep.path, unresolved: true });
                continue;
            }
            edges.push({ from: from.id, to: target.id, table: dep.table });
        }
    }
    const uniq = new Map();
    for (const edge of edges) uniq.set(edge.from + '\u0000' + edge.to, edge);
    const sortedEdges = [...uniq.values()].sort((a, b) => (a.from + a.to).localeCompare(b.from + b.to));
    const sortedCrates = crates.sort((a, b) => a.id.localeCompare(b.id));
    return { nativeRoot: 'native', crates: sortedCrates, edges: sortedEdges, problems: problems.sort(), excluded: exclusions };
}
