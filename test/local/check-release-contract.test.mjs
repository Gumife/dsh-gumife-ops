// bin/check-release.mjs is the release closure gate: it runs in pre-push and before a
// publish, and until now no test had ever loaded it. Only its refusals are asserted here,
// because a passing run needs a real payload, three cooperating sub-checks and IPC digests.
// Those refusals are still the half that matters: each one exists because a release once
// shipped with the thing it now refuses.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const CHECK = join(REPO, 'bin', 'check-release.mjs')

/** The smallest tree that survives every check before the payload gate. */
function tree(mutate = () => {}) {
    const root = mkdtempSync(join(tmpdir(), 'ops-check-release-'))
    const pkg = { name: 'dsh-gumife-ops', version: '1.2.3', os: ['win32'], cpu: ['x64'], files: [] }
    const manifest = {
        version: '1.2.3',
        contributes: {
            'x-components': [{
                id: 'dsh-gumife-ops',
                targets: ['win32-x64'],
            }],
        },
    }
    // The declared runtime directory is created before the mutation runs, never after: a case
    // that removes it must not have it recreated underneath.
    mkdirSync(join(root, 'runtime', 'win32-x64'), { recursive: true })
    mutate(pkg, manifest, root)
    writeFileSync(join(root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
    writeFileSync(join(root, 'dsh-plugin.json'), JSON.stringify(manifest, null, 2) + '\n')
    return root
}

/** Run the gate over a tree and return what it said. */
function run(root) {
    const outcome = spawnSync(process.execPath, [CHECK, '--root', root], { encoding: 'utf8', cwd: root })
    return { code: outcome.status, text: (outcome.stdout || '') + (outcome.stderr || '') }
}

const cases = [
    ['a second component', (pkg, manifest) => { manifest.contributes['x-components'].push({ id: 'other', targets: ['win32-x64'] }) },
        /must declare exactly the merged dsh-gumife-ops component/u],
    ['a declared target the resolver does not know', (pkg, manifest) => { manifest.contributes['x-components'][0].targets.push('linux-arm64') },
        /Declared scope .* and resolver PLATFORMS .* disagree/u],
    ['an os the targets do not imply', (pkg) => { pkg.os = ['linux'] },
        /Package os\/cpu and exact target declarations disagree/u],
    ['a shell payload smuggled in as a dependency', (pkg) => { pkg.optionalDependencies = { '@dsh-ops/bash-win32-x64': '1.0.0' } },
        /must not be a package dependency/u],
    ['a postinstall that would fetch a payload', (pkg) => { pkg.scripts = { postinstall: 'node fetch.mjs' } },
        /must not download shell payloads from postinstall/u],
    ['a runtime target nobody declared', (pkg, manifest, root) => { mkdirSync(join(root, 'runtime', 'linux-x64'), { recursive: true }) },
        /Unexpected runtime targets in release: linux-x64/u],
    ['a declared target with no runtime', (pkg, manifest, root) => { rmSync(join(root, 'runtime', 'win32-x64'), { recursive: true, force: true }) },
        /Release is missing win32-x64; every declared target is required/u],
]

for (const [what, mutate, pattern] of cases) {
    test('the release closure refuses ' + what, () => {
        const root = tree(mutate)
        const outcome = run(root)
        assert.notEqual(outcome.code, 0, 'the gate must fail, not pass, when ' + what)
        assert.match(outcome.text, pattern)
    })
}

test('the payload gate is what a well-declared tree fails on, so every check above it passed', () => {
    const root = tree()
    const outcome = run(root)
    assert.notEqual(outcome.code, 0)
    assert.match(outcome.text, /Native runtime gate failed/u,
        'a tree with agreeing declarations must reach the payload gate, not an earlier refusal')
})
