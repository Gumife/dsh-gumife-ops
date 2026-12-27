#!/usr/bin/env node
/**
 * The runtime map: four layers that do not show up in the import graph at all.
 *
 * arch/LAYERS.md answers "who imports whom inside lib/". This answers the question a newcomer
 * actually asks — what runs where, what mounts what, and what tears it down — across the four
 * separate runtimes this plugin spans: the host's Cordis fiber, the browser bundle, the worker
 * process boundary, and the Rust workspace behind it.
 *
 * Every line number below is resolved from the sources at generation time, so a reference cannot
 * drift: if lib/index.js grows a header, this file prints the new line instead of a stale one.
 * That is the reason this is generated rather than written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildGraph } from './scan.mjs';
import { GENERATED, HUB_CEILINGS } from './layers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(here, '..');

/** 1-based line of the first match, or null when the pattern is gone (which is itself reported). */
function lineOf(root, relPath, pattern) {
    const file = path.join(root, relPath);
    if (!fs.existsSync(file)) return null;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
        if (pattern.test(lines[index])) return index + 1;
    }
    return null;
}

function ref(root, relPath, pattern, label) {
    const line = lineOf(root, relPath, pattern);
    return line === null ? relPath + ' (' + label + ' not found)' : relPath + ':' + line;
}

/** Files each runtime layer owns, so the map says where to look rather than only what exists. */
const RUNTIME_LAYERS = [
    {
        key: 'host',
        title: '1. Host fiber — the plugin the running DSH process loads',
        owns: ['lib/index.js'],
        notes: [
            'One fiber. The package root exports apply, and every feature (panel, tui, delivery gate, download guard, presets, settings, integrations) is mounted from that single fiber with its own validated slice of the configuration row.',
            'Sub-plugins are registered through host.plugin(module, payload); each carries its own name and apply, which is why the contract requires the two to appear together.',
            'Teardown is not a separate code path: saving the row remounts the fiber, so a disabled feature is removed the same way it was added.',
        ],
    },
    {
        key: 'browser',
        title: '2. Browser bundle — what the DSH page executes',
        owns: ['lib/client.js'],
        notes: [
            'The only client artifact a running host loads. It is a single file wrapped in window.__ModuleLoader__.load({id, factory}) with the whole client module tree inlined, so its sources stay in lib/client/, lib/components/ and lib/panel/.',
            'Editing the bundle by hand is the failure mode this layer exists to name: bin/build-client.mjs bakes it, bin/check-client.mjs compares the structural contract (module set, import maps, exported names) and reports a hand edit.',
        ],
    },
    {
        key: 'worker',
        title: '3. Worker boundary — the JavaScript that talks to native code',
        owns: ['lib/execution/'],
        notes: [
            'Nothing in lib/ calls into Rust in-process. lib/execution/ speaks a protocol to a worker process built from native/, which is why this directory holds the transport, the resident/session lifetime, the spill file handling and the settlement of a call.',
            'execution/protocol.js is the shared vocabulary and is one of the hubs under a frozen ceiling: widening it changes both sides of the boundary at once.',
        ],
    },
    {
        key: 'rust',
        title: '4. Rust workspace — the worker binaries and their crates',
        owns: ['native/'],
        notes: [
            'A Cargo workspace with the package itself as the root crate and a [[bin]] worker target. File, document, search, result and batch work live in their own crates over cap-std, so the capability boundary is enforced by the type system rather than by a string check.',
            'unsafe_code = "forbid" is set at the workspace root, so this layer has no unsafe escape hatch to reason about.',
        ],
    },
];

const REPRODUCE = [
    'node arch/scan.mjs',
    'node arch/architecture.mjs',
    'node scripts/test-local.mjs',
];

export function renderArchitecture(graph, { root = DEFAULT_ROOT } = {}) {
    const lines = [];
    const entryApply = ref(root, 'lib/index.js', /export async function apply\b/, 'apply');
    const entryMount = ref(root, 'lib/index.js', /host\.plugin\(/, 'host.plugin');
    const clientBuild = ref(root, 'bin/build-client.mjs', /^/, 'build entry');
    const clientCheck = ref(root, 'bin/check-client.mjs', /^/, 'check entry');
    const rustManifest = path.join(root, 'native', 'Cargo.toml');
    const rustVersion = fs.existsSync(rustManifest)
        ? (/^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(rustManifest, 'utf8')) ?? [null, 'unknown'])[1]
        : 'unknown';
    const applies = graph.nodes.filter((node) => {
        const file = path.join(root, 'lib', node.id);
        if (!fs.existsSync(file)) return false;
        return /^[\t ]*export\s+(?:async\s+)?(?:function|const)\s+apply\b/m.test(fs.readFileSync(file, 'utf8'));
    });

    lines.push('# Plugin architecture (generated)');
    lines.push('');
    lines.push('Generated by arch/architecture.mjs from the sources and from arch/graph.json data.');
    lines.push('Do not edit by hand. Every line number here is resolved at generation time, so a');
    lines.push('reference cannot drift away from the file it names.');
    lines.push('');
    lines.push('## What this plugin is');
    lines.push('');
    lines.push('A DeepSeek Harness plugin published as one row. The host loads the package root,');
    lines.push('which exports ' + entryApply + ' and mounts every feature from that single fiber at');
    lines.push(entryMount + '. Four separate runtimes are involved, and only one of them is');
    lines.push('JavaScript running in the host process.');
    lines.push('');
    lines.push('## Measured size');
    lines.push('');
    lines.push('| what | count |');
    lines.push('| --- | --- |');
    lines.push('| lib/ JavaScript files | ' + graph.scanned.files + ' |');
    lines.push('| lib/ import edges | ' + graph.scanned.edges + ' |');
    lines.push('| files in an import cycle | ' + graph.components.cyclicFiles + ' |');
    lines.push('| modules exporting apply (one plugin each) | ' + applies.length + ' |');
    lines.push('| Rust crates in the workspace | ' + (graph.rust ? graph.rust.crates.length : 0) + ' |');
    lines.push('| Rust path dependency edges | ' + (graph.rust ? graph.rust.edges.length : 0) + ' |');
    lines.push('| hubs under a frozen dependency ceiling | ' + Object.keys(HUB_CEILINGS).length + ' |');
    lines.push('');
    for (const layer of RUNTIME_LAYERS) {
        lines.push('## ' + layer.title);
        lines.push('');
        if (layer.key === 'host') {
            lines.push('Entrypoint: ' + layer.owns.map((p) => ref(root, p, /export\s+(?:async\s+)?function\s+apply/u)).join(', ') + '. The host loads this one file; every other module arrives through it.');
        }
        else if (layer.key === 'browser') {
            lines.push('Owns: ' + GENERATED.map((item) => item.path + ' (generated by ' + clientBuild + ')').join(', ') + '.');
        }
        else if (layer.key === 'worker') {
            const owned = graph.nodes.filter((node) => node.id.startsWith('execution/'));
            const deepest = owned.reduce((best, node) => (node.depth > best.depth ? node : best), owned[0]);
            lines.push('Owns: lib/execution/ — ' + owned.length + ' scanned file(s); the deepest one is ' + (deepest ? deepest.id + ' at depth ' + deepest.depth + ' (layer ' + deepest.layer + ')' : 'n/a') + '.');
            const protocol = graph.nodes.find((node) => node.id === 'execution/protocol.js');
            if (protocol) lines.push('Protocol vocabulary: execution/protocol.js, imported by ' + protocol.indegree + ' file(s).');
        }
        else if (layer.key === 'rust') {
            if (graph.rust) {
                lines.push('Version ' + rustVersion + ', ' + graph.rust.crates.length + ' crates, ' + graph.rust.edges.length + ' path edges.');
                lines.push('');
                lines.push('| crate | directory | binary |');
                lines.push('| --- | --- | --- |');
                for (const crate of graph.rust.crates) {
                    lines.push('| ' + crate.id + ' | ' + crate.dir + ' | ' + (crate.bins.length ? crate.bins.join(', ') : '-') + ' |');
                }
                if (graph.rust.problems.length) lines.push('');
                for (const problem of graph.rust.problems) lines.push('PROBLEM: ' + problem);
            }
            else lines.push('Rust graph not built for this run.');
        }
        lines.push('');
        for (const note of layer.notes) {
            lines.push(note);
            lines.push('');
        }
    }
    lines.push('## Where the boundaries are written down');
    lines.push('');
    lines.push('- arch/LAYERS.md — measured depth, hubs and directory pairs, regenerated by the scanner.');
    lines.push('- arch/layers.mjs — the declarations: depth bands, frozen hub ceilings, generated list.');
    lines.push('- arch/contract.mjs — the five rules, each one a predicate over the measured graph.');
    lines.push('- test/local/arch-contract.test.mjs — where a rule becomes fatal, including the synthetic graph that proves each one still fires.');
    lines.push('');
    lines.push('## Reproducing');
    lines.push('');
    for (const command of REPRODUCE) lines.push('    ' + command);
    lines.push('');
    return lines.join('\n');
}

function writeIfChanged(file, content) {
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (existing === content) return false;
    fs.writeFileSync(file, content, 'utf8');
    return true;
}

function main() {
    const graph = buildGraph();
    const target = path.join(DEFAULT_ROOT, 'arch', 'ARCHITECTURE.md');
    const changed = writeIfChanged(target, renderArchitecture(graph));
    console.log('arch/architecture: ' + graph.scanned.files + ' files, ' + graph.rust.crates.length + ' crates, '
        + (changed ? 'wrote ARCHITECTURE.md' : 'nothing changed'));
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        process.exitCode = main();
    }
    catch (error) {
        console.error('arch/architecture: ' + String(error?.message ?? error));
        process.exitCode = 1;
    }
}
