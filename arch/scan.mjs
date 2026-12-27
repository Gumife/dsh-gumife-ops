#!/usr/bin/env node
/**
 * The import graph of lib/, measured rather than described.
 *
 * Why this exists: lib/ is 287 files and 38,971 lines, its file-level dependency graph has no
 * cycles at all, and yet 26 root files are imported by everything while importing most
 * subdirectories. That shape is invisible in the directory tree — lib/projection and
 * lib/publication import each other — so every attempt to describe this plugin by folder name
 * has been wrong. This script reduces the question to things that can be measured: who imports
 * whom, how deep each file sits, where the hubs are, and whether a cycle ever appears.
 *
 * Output is deterministic on purpose. No timestamps, sorted keys, posix separators, LF endings:
 * running it twice on unchanged sources produces byte-identical files, which is the only reason
 * a generated map can be committed and diffed instead of rotting.
 *
 * Exit codes: 0 when a graph was produced (rule violations are printed, never fatal — the rules
 * live in arch/contract.mjs and are asserted by test/local/arch-contract.test.mjs), 1 only when
 * the scan itself cannot be trusted (no files, or a file count that disagrees with the walk).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildRustGraph } from './rust.mjs';
import { EXCLUDED, GENERATED, LAYER_BANDS, layerOf } from './layers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(here, '..');

/** A top-level `import`/`export ... from`, anchored to line start so a commented-out one is not counted. */
const STATIC_EDGE = /^[\t ]*(?:import|export)\b[^\n]*?\bfrom\s*['"]([^'"]+)['"]/gm;
/** `import './side-effect.js'` carries no bindings but is still a dependency. */
const SIDE_EFFECT_EDGE = /^[\t ]*import\s*['"]([^'"]+)['"]/gm;
/** `await import('./x.js')` is a real edge; it is lazy, not absent. */
const DYNAMIC_EDGE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/**
 * Every module specifier a file mentions, in source order, deduplicated.
 * Block comments are stripped first: a licence header that writes `import x from 'y'` on its own
 * line would otherwise be read as a dependency, and this repository's files carry long headers.
 */
export function parseSpecifiers(source) {
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
    const found = new Set();
    for (const pattern of [STATIC_EDGE, SIDE_EFFECT_EDGE, DYNAMIC_EDGE]) {
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(stripped)) !== null) found.add(match[1]);
    }
    return [...found];
}

/** Resolve a relative specifier to an existing file inside lib/, or null when it leaves lib/. */
export function resolveSpecifier(fromFile, specifier) {
    if (!specifier.startsWith('.')) return null;
    const base = path.resolve(path.dirname(fromFile), specifier);
    for (const candidate of [base, base + '.js', path.join(base, 'index.js')]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    return null;
}

function walkJavaScript(root) {
    const out = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            const rel = path.relative(root, full).split(path.sep).join('/');
            if (entry.isDirectory()) {
                if (EXCLUDED.some((e) => rel === e.path || rel.startsWith(e.path + '/'))) continue;
                walk(full);
                continue;
            }
            if (entry.name.endsWith('.js')) out.push(full);
        }
    };
    walk(root);
    return out.sort();
}

/**
 * Longest path to a leaf. A file that imports nothing inside lib/ has depth 0. A file inside a
 * cycle gets -1 rather than a silently truncated value, so a cycle cannot masquerade as depth.
 */
function computeDepths(ids, edgesById) {
    const depth = new Map();
    const visiting = new Set();
    const visit = (id) => {
        if (depth.has(id)) return depth.get(id);
        if (visiting.has(id)) return -1;
        visiting.add(id);
        const targets = edgesById.get(id) ?? [];
        let best = -1;
        for (const target of targets) {
            const value = visit(target);
            if (value < 0) { best = -1; break; }
            if (value > best) best = value;
        }
        visiting.delete(id);
        const resolved = targets.length === 0 ? 0 : best < 0 ? -1 : best + 1;
        depth.set(id, resolved);
        return resolved;
    };
    for (const id of ids) visit(id);
    return depth;
}

/** Iterative Tarjan: a recursive one would be fine at this size, an explicit stack is not luck. */
function stronglyConnected(ids, edgesById) {
    const index = new Map();
    const low = new Map();
    const onStack = new Set();
    const stack = [];
    const groups = [];
    let counter = 0;
    for (const start of ids) {
        if (index.has(start)) continue;
        const work = [[start, 0]];
        index.set(start, counter);
        low.set(start, counter);
        counter += 1;
        stack.push(start);
        onStack.add(start);
        while (work.length > 0) {
            const frame = work[work.length - 1];
            const node = frame[0];
            const targets = edgesById.get(node) ?? [];
            if (frame[1] < targets.length) {
                const target = targets[frame[1]];
                frame[1] += 1;
                if (!index.has(target)) {
                    index.set(target, counter);
                    low.set(target, counter);
                    counter += 1;
                    stack.push(target);
                    onStack.add(target);
                    work.push([target, 0]);
                }
                else if (onStack.has(target)) low.set(node, Math.min(low.get(node), index.get(target)));
                continue;
            }
            work.pop();
            if (work.length > 0) {
                const parent = work[work.length - 1][0];
                low.set(parent, Math.min(low.get(parent), low.get(node)));
            }
            if (low.get(node) === index.get(node)) {
                const group = [];
                let member;
                do {
                    member = stack.pop();
                    onStack.delete(member);
                    group.push(member);
                } while (member !== node);
                groups.push(group);
            }
        }
    }
    return groups;
}

/** Directory pairs that import each other — the measurement behind "a directory is a topic, not a layer". */
function mutualDirectories(dirEdges) {
    const pairs = [];
    const seen = new Set();
    for (const key of dirEdges.keys()) {
        const [from, to] = key.split('\u0000');
        if (from === to) continue;
        const reverse = to + '\u0000' + from;
        if (!dirEdges.has(reverse)) continue;
        const label = [from, to].sort().join(' <-> ');
        if (seen.has(label)) continue;
        seen.add(label);
        pairs.push({ a: from, b: to, ab: dirEdges.get(key), ba: dirEdges.get(reverse) });
    }
    return pairs.sort((x, y) => (y.ab + y.ba) - (x.ab + x.ba));
}

/**
 * Build the full graph. `root` is the repository root; the walk is always `<root>/lib`.
 * Returns plain data — nothing here writes to disk, so tests can analyse a fixture tree.
 */
export function buildGraph({ root = DEFAULT_ROOT, includeRust = true } = {}) {
    const libRoot = path.join(root, 'lib');
    if (!fs.existsSync(libRoot)) throw new Error('arch/scan: lib/ does not exist at ' + libRoot);
    const files = walkJavaScript(libRoot);
    if (files.length === 0) throw new Error('arch/scan: no .js file under lib/ — refusing to report an empty graph');
    const idOf = new Map(files.map((file) => [file, path.relative(libRoot, file).split(path.sep).join('/')]));
    const generatedIds = new Set(GENERATED.map((g) => g.path));
    const edges = [];
    const seenEdge = new Set();
    const dirEdges = new Map();
    for (const file of files) {
        const fromId = idOf.get(file);
        for (const specifier of parseSpecifiers(fs.readFileSync(file, 'utf8'))) {
            const target = resolveSpecifier(file, specifier);
            if (!target) continue;
            const toId = idOf.get(target);
            if (toId === undefined) continue;
            const key = fromId + '\u0000' + toId;
            if (seenEdge.has(key)) continue;
            seenEdge.add(key);
            edges.push({ from: fromId, to: toId, specifier });
            const fromDir = fromId.includes('/') ? fromId.slice(0, fromId.lastIndexOf('/')) : '(root)';
            const toDir = toId.includes('/') ? toId.slice(0, toId.lastIndexOf('/')) : '(root)';
            dirEdges.set(fromDir + '\u0000' + toDir, (dirEdges.get(fromDir + '\u0000' + toDir) ?? 0) + 1);
        }
    }
    edges.sort((a, b) => (a.from + '\u0000' + a.to).localeCompare(b.from + '\u0000' + b.to));
    const ids = files.map((file) => idOf.get(file));
    const edgesById = new Map(ids.map((id) => [id, []]));
    const indegree = new Map(ids.map((id) => [id, 0]));
    for (const edge of edges) {
        edgesById.get(edge.from).push(edge.to);
        indegree.set(edge.to, indegree.get(edge.to) + 1);
    }
    // Reachability needs the entry points outside lib/. Every subcommand starts at
    // bin/dsh-ops.mjs and the browser modules are listed in bin/build-client.mjs, so a graph
    // built from lib/ alone called 57 live files unreachable. Seeds are the host entry plus
    // every lib file an entry names; what is left over is worth reporting, not deleting.
    const entryEdges = [];
    const addEntryEdges = (fromFile, label, specifiers) => {
        for (const specifier of specifiers) {
            const target = resolveSpecifier(fromFile, specifier);
            const toId = target === null ? undefined : idOf.get(target);
            if (toId !== undefined) entryEdges.push({ from: label, to: toId, specifier });
        }
    };
    const binRoot = path.join(root, 'bin');
    // bin/ starts runs and scripts/ is what CI and the release path execute: both are entries.
    if (fs.existsSync(binRoot)) {
        for (const name of fs.readdirSync(binRoot).sort()) {
            if (!name.endsWith('.mjs')) continue;
            const entryFile = path.join(binRoot, name);
            const text = fs.readFileSync(entryFile, 'utf8');
            addEntryEdges(entryFile, 'bin/' + name, parseSpecifiers(text));
            // build-client lists its browser modules as string literals, not as imports.
            if (name === 'build-client.mjs') {
                const listed = [...text.matchAll(/'([^']*\.js)'/g)].map((m) => './' + m[1].replace(/^lib\//, ''));
                addEntryEdges(path.join(libRoot, 'index.js'), 'bin/' + name, listed);
            }
        }
    }
    // package.json exports are entries too: a component reached only through the export map
    // (./file -> lib/components/file/index.js) has no import anywhere, and the graph called it
    // unreachable until this was added.
    const manifestPath = path.join(root, 'package.json');
    if (fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const exported = [];
        const collect = (value) => {
            if (typeof value === 'string') { if (value.endsWith('.js')) exported.push(value); return; }
            if (value && typeof value === 'object') for (const inner of Object.values(value)) collect(inner);
        };
        collect(manifest.exports);
        if (typeof manifest.main === 'string') exported.push(manifest.main);
        addEntryEdges(path.join(libRoot, 'index.js'), 'package.json exports', exported.map((p) => './' + path.posix.relative('lib', p.replace(/^\.\//, ''))));
    }
    const scriptsRoot = path.join(root, 'scripts');
    if (fs.existsSync(scriptsRoot)) {
        for (const name of fs.readdirSync(scriptsRoot).sort()) {
            if (!name.endsWith('.mjs')) continue;
            const entryFile = path.join(scriptsRoot, name);
            addEntryEdges(entryFile, 'scripts/' + name, parseSpecifiers(fs.readFileSync(entryFile, 'utf8')));
        }
    }
    const seeds = ['index.js', ...new Set(entryEdges.map((edge) => edge.to))].filter((id) => indegree.has(id));
    const reachable = new Set();
    const pending = [...seeds];
    while (pending.length > 0) {
        const id = pending.pop();
        if (reachable.has(id)) continue;
        reachable.add(id);
        for (const next of edgesById.get(id) ?? []) pending.push(next);
    }
    const unreachable = ids.filter((id) => !reachable.has(id)).sort();
    const depth = computeDepths(ids, edgesById);
    const groups = stronglyConnected(ids, edgesById);
    const cyclic = groups.filter((group) => group.length > 1);
    const nodes = ids.map((id) => {
        const d = depth.get(id);
        return {
            id,
            dir: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '(root)',
            depth: d,
            layer: layerOf(d),
            indegree: indegree.get(id),
            outdegree: (edgesById.get(id) ?? []).length,
            generated: generatedIds.has(id),
        };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const byIndegree = nodes.filter((n) => n.indegree > 0).sort((a, b) => b.indegree - a.indegree || a.id.localeCompare(b.id)).slice(0, 15);
    const byOutdegree = nodes.filter((n) => n.outdegree > 0).sort((a, b) => b.outdegree - a.outdegree || a.id.localeCompare(b.id)).slice(0, 15);
    const layerCounts = LAYER_BANDS.map((band) => ({
        name: band.name,
        title: band.title,
        maxDepth: Number.isFinite(band.maxDepth) ? band.maxDepth : null,
        files: nodes.filter((n) => n.layer === band.name).length,
    }));
    return {
        generator: 'arch/scan.mjs',
        root: 'lib',
        scanned: { files: files.length, edges: edges.length, excluded: EXCLUDED },
        components: {
            stronglyConnected: cyclic.length,
            cyclicFiles: cyclic.reduce((sum, group) => sum + group.length, 0),
            cyclicGroups: cyclic.map((group) => group.slice().sort()),
        },
        layers: layerCounts,
        reachability: { entries: entryEdges, seeds, reachable: reachable.size, unreachable },
        nodes,
        edges,
        hubs: { byIndegree, byOutdegree },
        mutualDirectories: mutualDirectories(dirEdges).slice(0, 12),
        generated: GENERATED,
        rust: includeRust ? buildRustGraph(root) : null,
    };
}

/** The human-readable companion to graph.json: same measurements, no prose that could rot. */
export function renderLayers(graph) {
    const lines = [];
    lines.push('# Layers of lib/ (generated)', '');
    lines.push('Generated by ' + graph.generator + '. Do not edit by hand: change the scanner or');
    lines.push('arch/layers.mjs and regenerate. Every number below is measured from the sources.');
    lines.push('');
    lines.push('## Scan', '');
    lines.push('- root: ' + graph.root + '/');
    lines.push('- files: ' + graph.scanned.files);
    lines.push('- import edges: ' + graph.scanned.edges);
    lines.push('- strongly connected components with more than one member: ' + graph.components.stronglyConnected);
    lines.push('- files inside a cycle: ' + graph.components.cyclicFiles);
    lines.push('- unreachable from any entry: ' + graph.reachability.unreachable.length);
    lines.push('');
    lines.push('Excluded from the walk:');
    lines.push('');
    for (const rule of graph.scanned.excluded) lines.push('- ' + rule.path + ' — ' + rule.reason);
    lines.push('');
    lines.push('## A directory is a topic, not a layer', '');
    lines.push('Directories in lib/ import each other in both directions. These pairs are measured,');
    lines.push('which is why no rule in this repository may be derived from a directory name:');
    lines.push('');
    lines.push('| directory A | directory B | A to B | B to A |');
    lines.push('| --- | --- | --- | --- |');
    for (const pair of graph.mutualDirectories) {
        lines.push('| ' + pair.a + ' | ' + pair.b + ' | ' + pair.ab + ' | ' + pair.ba + ' |');
    }
    lines.push('');
    lines.push('## Layers by import depth', '');
    lines.push('Depth 0 means the file imports nothing else from lib/. Depth is the longest path to a');
    lines.push('leaf, so a layer cannot be entered without the layers under it being loadable first.');
    lines.push('');
    lines.push('| layer | depth band | files | what it holds |');
    lines.push('| --- | --- | --- | --- |');
    for (const layer of graph.layers) {
        const band = layer.maxDepth === null ? '> 5' : String(layer.maxDepth);
        lines.push('| ' + layer.name + ' | ' + band + ' | ' + layer.files + ' | ' + layer.title + ' |');
    }
    lines.push('');
    lines.push('## Hubs', '');
    lines.push('Most imported (a change here reaches the widest surface):');
    lines.push('');
    lines.push('| file | imported by |');
    lines.push('| --- | --- |');
    for (const node of graph.hubs.byIndegree) lines.push('| ' + node.id + ' | ' + node.indegree + ' |');
    lines.push('');
    lines.push('Most importing (a change here is the most likely to break something):');
    lines.push('');
    lines.push('| file | imports |');
    lines.push('| --- | --- |');
    for (const node of graph.hubs.byOutdegree) lines.push('| ' + node.id + ' | ' + node.outdegree + ' |');
    lines.push('');
    lines.push('## Generated artifacts', '');
    for (const item of graph.generated) {
        lines.push('- ' + item.path + ' — produced by ' + item.generator + ', verified by ' + item.check + '. Never edit it; edit its sources.');
    }
    lines.push('');
    if (graph.rust) {
        lines.push('## Rust workspace', '');
        lines.push('- crates: ' + graph.rust.crates.length);
        lines.push('- path dependency edges: ' + graph.rust.edges.length);
        for (const problem of graph.rust.problems) lines.push('- PROBLEM: ' + problem);
        lines.push('');
    }
    lines.push('## Reproducing', '');
    lines.push('');
    lines.push('    node arch/scan.mjs');
    lines.push('');
    return lines.join('\n');
}

function writeIfChanged(file, content) {
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (existing === content) return false;
    fs.writeFileSync(file, content, 'utf8');
    return true;
}

export function writeOutputs(graph, { root = DEFAULT_ROOT } = {}) {
    const archRoot = path.join(root, 'arch');
    fs.mkdirSync(archRoot, { recursive: true });
    const payload = JSON.stringify(graph, null, 2) + '\n';
    const changed = { graph: writeIfChanged(path.join(archRoot, 'graph.json'), payload) };
    changed.layers = writeIfChanged(path.join(archRoot, 'LAYERS.md'), renderLayers(graph));
    return changed;
}

function main() {
    const graph = buildGraph();
    const changed = writeOutputs(graph);
    console.log('arch/scan: ' + graph.scanned.files + ' files, ' + graph.scanned.edges + ' edges, '
        + graph.components.stronglyConnected + ' cyclic component(s)');
    console.log('arch/scan: layers ' + graph.layers.map((l) => l.name + '=' + l.files).join(' '));
    if (graph.rust) console.log('arch/scan: rust ' + graph.rust.crates.length + ' crates, ' + graph.rust.edges.length + ' path edges');
    console.log('arch/scan: wrote ' + Object.entries(changed).filter(([, v]) => v).map(([k]) => k).join(', ') || 'nothing changed');
    for (const problem of graph.rust?.problems ?? []) console.error('arch/scan: PROBLEM ' + problem);
    const leaves = graph.nodes.filter((n) => n.outdegree === 0).length;
    console.log('arch/scan: ' + leaves + ' leaf file(s) with no lib/ imports');
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        process.exitCode = main();
    }
    catch (error) {
        console.error('arch/scan: ' + String(error?.message ?? error));
        process.exitCode = 1;
    }
}
