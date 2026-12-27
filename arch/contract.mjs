/**
 * The rules this repository's architecture is allowed to break, as data rather than prose.
 *
 * Each rule is a predicate over the measured graph plus the sources it was built from, so the
 * answer changes when the code changes. Nothing here writes files and nothing here exits
 * non-zero: `evaluate` returns findings, and test/local/arch-contract.test.mjs decides what a
 * finding means. That split is why a finding can be printed by a report and still be fatal in CI.
 *
 * Rules are deliberately few. A rule that no commit in this repository could ever violate is a
 * rule that measures nothing, and the accepted-answer test for each one below is the synthetic
 * graph in arch-contract.test.mjs that makes it fire.
 */
import fs from 'node:fs';
import path from 'node:path';
import { APPLY_EXPORT, GENERATED, HUB_CEILINGS } from './layers.mjs';

/** `export function apply` / `export async function apply` / `export const apply`. */
const APPLY_PATTERN = /^[\t ]*export\s+(?:async\s+)?(?:function|const|let|var)\s+apply\b/m;
/** `export const name = ...` / `export { name }` / `export function name`. */
const NAME_PATTERN = /^[\t ]*export\s+(?:const|let|var|function|class)\s+name\b|^[\t ]*export\s*\{[^}]*\bname\b[^}]*\}/m;

/**
 * R1. The file-level import graph has no cycles.
 * A cycle means two files must be loaded together, which makes every layer statement above them
 * conditional. The measured value is zero; any other value is a regression, not a judgement call.
 */
function ruleNoCycle(graph) {
    const findings = [];
    for (const group of graph.components.cyclicGroups) {
        findings.push({
            rule: 'no-cycle',
            message: 'import cycle: ' + group.join(' -> '),
            files: group,
        });
    }
    return findings;
}

/**
 * R2. A hub may not grow new dependencies without saying so here.
 * The ceiling is the measured out-degree, so this fires on the first added edge rather than on
 * some threshold nobody remembers choosing.
 */
function ruleHubCeiling(graph, options) {
    const ceilings = options.ceilings ?? HUB_CEILINGS;
    const findings = [];
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    for (const [id, ceiling] of Object.entries(ceilings)) {
        const node = byId.get(id);
        if (!node) {
            findings.push({
                rule: 'hub-ceiling',
                message: 'declared hub no longer exists: ' + id,
                files: [id],
            });
            continue;
        }
        if (node.outdegree > ceiling) {
            findings.push({
                rule: 'hub-ceiling',
                message: id + ' now imports ' + node.outdegree + ' lib/ files, ceiling is ' + ceiling,
                files: [id],
                actual: node.outdegree,
                ceiling,
            });
        }
    }
    return findings;
}

/**
 * R3. Every apply-capable module is addressable.
 * lib/index.js registers sub-plugins with host.plugin(module), which reads module.name; an
 * anonymous apply export is a plugin the host cannot name in its diagnostics or its config row.
 */
function ruleApplyNeedsName(graph, options) {
    const read = options.readSource;
    const findings = [];
    for (const node of graph.nodes) {
        const source = read(node.id);
        if (source === null) continue;
        if (!APPLY_PATTERN.test(source)) continue;
        if (NAME_PATTERN.test(source)) continue;
        findings.push({
            rule: 'apply-needs-name',
            message: node.id + ' exports apply without exporting name',
            files: [node.id],
        });
    }
    return findings;
}

/**
 * R4. No source imports a generated artifact.
 * client.js is baked from lib/client/ + lib/components/ + lib/panel/ by bin/build-client.mjs.
 * An import of it would make a build product load-bearing and hide the real source of truth.
 */
function ruleNoImportOfGenerated(graph) {
    const generated = new Set(GENERATED.map((item) => item.path));
    const findings = [];
    for (const edge of graph.edges) {
        if (!generated.has(edge.to)) continue;
        findings.push({
            rule: 'no-import-of-generated',
            message: edge.from + ' imports generated artifact ' + edge.to,
            files: [edge.from, edge.to],
        });
    }
    return findings;
}

/**
 * R5. A declared generator still names a file that exists.
 * A stale entry here is how a check quietly stops covering anything — the state bin/check-client.mjs
 * was written to end for its own baseline.
 */
function ruleGeneratedIsReal(graph, options) {
    const findings = [];
    const ids = new Set(graph.nodes.map((node) => node.id));
    for (const item of GENERATED) {
        if (!ids.has(item.path)) {
            findings.push({
                rule: 'generated-is-real',
                message: 'declared generated artifact is missing from lib/: ' + item.path,
                files: [item.path],
            });
        }
        if (options.checkGenerator === false) continue;
        const generator = path.join(options.root ?? '.', item.generator);
        if (!fs.existsSync(generator)) {
            findings.push({
                rule: 'generated-is-real',
                message: 'declared generator does not exist: ' + item.generator,
                files: [item.generator],
            });
        }
    }
    return findings;
}

/** Rule id -> how to produce its findings. Order is the order they are reported in. */
export const RULES = [
    { id: 'no-cycle', description: 'the file-level import graph is acyclic', run: ruleNoCycle },
    { id: 'hub-ceiling', description: 'a hub may not import more than its declared ceiling', run: ruleHubCeiling },
    { id: 'apply-needs-name', description: 'every module exporting apply also exports name', run: ruleApplyNeedsName },
    { id: 'no-import-of-generated', description: 'no source imports a generated artifact', run: ruleNoImportOfGenerated },
    { id: 'generated-is-real', description: 'every declared generated artifact and its generator exist', run: ruleGeneratedIsReal },
];

/**
 * Run every rule. `root` is the repository root; `readSource` defaults to reading `<root>/lib/<id>`
 * and returning null when the file is not a regular file, so a synthetic graph can supply its own.
 */
export function evaluate(graph, options = {}) {
    const root = options.root ?? '.';
    const readSource = options.readSource ?? ((id) => {
        const file = path.join(root, 'lib', id);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
        return fs.readFileSync(file, 'utf8');
    });
    const findings = [];
    for (const rule of RULES) {
        const produced = rule.run(graph, { root, readSource, ceilings: options.ceilings });
        for (const finding of produced) findings.push({ ...finding, description: rule.description });
    }
    return {
        checked: RULES.map((rule) => rule.id),
        files: graph.nodes.length,
        findings,
        ok: findings.length === 0,
    };
}

/** One line per finding, or the all-clear. Used by the report and by the test's failure output. */
export function renderFindings(result) {
    if (result.ok) return 'arch/contract: ' + result.files + ' files, ' + result.checked.length + ' rules, no findings';
    const lines = ['arch/contract: ' + result.findings.length + ' finding(s) across ' + result.files + ' files'];
    for (const finding of result.findings) lines.push('  [' + finding.rule + '] ' + finding.message);
    return lines.join('\n');
}
