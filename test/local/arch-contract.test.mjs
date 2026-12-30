// The architecture rules are only worth having if each one can still fail. Every check below
// either reads the real tree or builds the smallest graph that makes one rule fire, so a rule
// that silently stopped matching anything turns this suite red instead of quietly passing.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildGraph, renderLayers } from '../../arch/scan.mjs';
import { renderArchitecture } from '../../arch/architecture.mjs';
import { evaluate, renderFindings } from '../../arch/contract.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1'));
const root = path.resolve(here, '../..');
let passed = 0;
const failures = [];
function check(name, fn) {
    try { fn(); passed += 1; console.log('ok   ' + name); }
    catch (err) { failures.push(name); console.log('FAIL ' + name + ': ' + err.message); }
}

const graph = buildGraph({ root });
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

/** The smallest graph a rule can be pointed at: nothing measured, everything supplied. */
function synthetic({ nodes = [], edges = [], cyclicGroups = [] } = {}) {
    return {
        generator: 'test',
        root: 'lib',
        scanned: { files: nodes.length, edges: edges.length, excluded: [] },
        components: {
            stronglyConnected: cyclicGroups.length,
            cyclicFiles: cyclicGroups.reduce((sum, group) => sum + group.length, 0),
            cyclicGroups,
        },
        layers: [],
        nodes: nodes.map((node) => ({ dir: '(root)', depth: 0, layer: 'foundation', indegree: 0, generated: false, ...node })),
        edges,
        hubs: { byIndegree: [], byOutdegree: [] },
        mutualDirectories: [],
        generated: [],
        rust: null,
    };
}

check('the walk and the graph agree on the file count', () => {
    if (graph.nodes.length !== graph.scanned.files) throw new Error(graph.nodes.length + ' nodes vs ' + graph.scanned.files + ' files');
    const ids = new Set(graph.nodes.map((node) => node.id));
    if (ids.size !== graph.nodes.length) throw new Error('duplicate node ids');
});

check('the walk stays inside lib/ and honours the exclusion list', () => {
    const stray = graph.nodes.filter((node) => !node.id.endsWith('.js') || node.id.startsWith('../') || node.id.startsWith('native/') || node.id.startsWith('runtime/'));
    if (stray.length) throw new Error('unexpected nodes: ' + stray.slice(0, 3).map((n) => n.id).join(', '));
});

check('the file-level import graph has no cycle', () => {
    if (graph.components.stronglyConnected !== 0) throw new Error(graph.components.stronglyConnected + ' cyclic component(s)');
    if (graph.components.cyclicFiles !== 0) throw new Error(graph.components.cyclicFiles + ' file(s) inside a cycle');
});

check('every measured file has a layer and a non-negative depth', () => {
    for (const node of graph.nodes) {
        if (node.depth < 0) throw new Error(node.id + ' sits in a cycle, depth ' + node.depth);
        if (node.layer === 'unknown') throw new Error(node.id + ' has no layer');
    }
});

check('no contract rule fires on the real tree', () => {
    const result = evaluate(graph, { root });
    if (!result.ok) throw new Error(renderFindings(result));
});

// --- the four negative checks: each rule must still be able to fail -------------------------

check('a cycle is reported rather than swallowed', () => {
    const g = synthetic({
        nodes: [{ id: 'a.js', outdegree: 1 }, { id: 'b.js', outdegree: 1 }],
        edges: [{ from: 'a.js', to: 'b.js' }, { from: 'b.js', to: 'a.js' }],
        cyclicGroups: [['a.js', 'b.js']],
    });
    const result = evaluate(g, { readSource: () => null, checkGenerator: false });
    if (!result.findings.some((f) => f.rule === 'no-cycle')) throw new Error('no-cycle did not fire');
});

check('a hub that grows a dependency fails its ceiling', () => {
    const g = synthetic({ nodes: [{ id: 'policy.js', outdegree: 2 }] });
    const result = evaluate(g, { readSource: () => null, ceilings: { 'policy.js': 1 }, checkGenerator: false });
    const finding = result.findings.find((f) => f.rule === 'hub-ceiling');
    if (!finding) throw new Error('hub-ceiling did not fire');
    if (!/imports 2 lib\/ files, ceiling is 1/u.test(finding.message)) throw new Error('unexpected message: ' + finding.message);
});

check('a declared hub that disappears fails too', () => {
    const g = synthetic({ nodes: [] });
    const result = evaluate(g, { readSource: () => null, ceilings: { 'gone.js': 0 }, checkGenerator: false });
    if (!result.findings.some((f) => f.rule === 'hub-ceiling' && /no longer exists/u.test(f.message)))
        throw new Error('a vanished hub was accepted');
});

check('an apply export without a name fails', () => {
    const g = synthetic({ nodes: [{ id: 'anonymous.js', outdegree: 0 }] });
    const sources = { 'anonymous.js': 'export function apply(ctx) { return ctx; }\n' };
    const result = evaluate(g, { readSource: (id) => sources[id] ?? null, checkGenerator: false, ceilings: {} });
    if (!result.findings.some((f) => f.rule === 'apply-needs-name')) throw new Error('apply-needs-name did not fire');
});

check('an apply export that does carry a name passes the same rule', () => {
    const g = synthetic({ nodes: [{ id: 'named.js', outdegree: 0 }] });
    const sources = { 'named.js': "export const name = 'x';\nexport function apply(ctx) { return ctx; }\n" };
    const result = evaluate(g, { readSource: (id) => sources[id] ?? null, checkGenerator: false, ceilings: {} });
    if (result.findings.some((f) => f.rule === 'apply-needs-name')) throw new Error('apply-needs-name fired on a named module');
});

check('a source that imports the generated client bundle fails', () => {
    const g = synthetic({ nodes: [{ id: 'a.js', outdegree: 1 }, { id: 'client.js', outdegree: 0 }], edges: [{ from: 'a.js', to: 'client.js' }] });
    const result = evaluate(g, { readSource: () => null, checkGenerator: false, ceilings: {} });
    if (!result.findings.some((f) => f.rule === 'no-import-of-generated')) throw new Error('no-import-of-generated did not fire');
});

check('a declared generated artifact that is missing fails', () => {
    const g = synthetic({ nodes: [] });
    const result = evaluate(g, { readSource: () => null, checkGenerator: false, ceilings: {} });
    if (!result.findings.some((f) => f.rule === 'generated-is-real')) throw new Error('generated-is-real did not fire');
});

// --- the committed map must be what the scanner produces right now -------------------------

check('arch/graph.json is what the scanner produces now', () => {
    const fresh = JSON.stringify(graph, null, 2) + '\n';
    if (read('arch/graph.json') !== fresh) throw new Error('arch/graph.json is stale — run node arch/scan.mjs');
});

check('arch/LAYERS.md is what the scanner produces now', () => {
    if (read('arch/LAYERS.md') !== renderLayers(graph)) throw new Error('arch/LAYERS.md is stale — run node arch/scan.mjs');
});

check('arch/ARCHITECTURE.md is what the generator produces now', () => {
    if (read('arch/ARCHITECTURE.md') !== renderArchitecture(graph, { root })) throw new Error('arch/ARCHITECTURE.md is stale — run node arch/architecture.mjs');
});

check('no line reference in the map is a dead pointer', () => {
    const text = renderArchitecture(graph, { root });
    if (/not found\)/u.test(text)) throw new Error('a resolved reference was not found: ' + (/[^\s]*\([^)]*not found\)/u.exec(text)?.[0] ?? ''));
});

check('every lib file is reachable from an entry, except the six documented stubs', () => {
    // Two-way on purpose: a new orphan fails here, and so does importing one of these without
    // dropping it from the list. The graph called 57 live files unreachable until bin/, scripts/
    // and the package.json export map were read as entries.
    const expected = [
        'adapter/dsh/types.js',
        'capabilities/types.js',
        'components/defaults.js',
        'components/mode-ops-ptc/index.js',
        'consumer/types.js',
        'execution/child-env.js',
        'kernel/outcome.js',
    ].sort();
    const actual = [...graph.reachability.unreachable].sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error('unreachable set changed: ' + JSON.stringify(actual) + ' — a new orphan appeared, or one of these is now imported and should leave the list');
    }
});
console.log('=== ' + passed + ' passed, ' + failures.length + ' failed');
if (failures.length) process.exitCode = 1;
