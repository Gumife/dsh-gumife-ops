/**
 * A runtime action is previewed, shown, and only then executed, so the plan is a boundary: it
 * must expire, it must refuse when the runtime changed underneath, it must survive no replay.
 * `RuntimeActions` had no test, and its refusals all look alike from the outside -- they are
 * `status` values, not thrown errors, so a caller that ignores them simply does the work.
 *
 * These pin the refusals that return *before* any effect: nothing below may touch the disk.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RuntimeActions } from '../../lib/settings/runtime-actions.js';

function fixture(overrides = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-actions-'));
    const actions = new RuntimeActions({ env: { DSH_HOME: home }, platform: 'win32', arch: 'x64', now: () => 1000, ...overrides });
    return { actions, home };
}

test('an action this host cannot perform is previewed without an id', () => {
    const { actions } = fixture({ platform: 'linux' });
    const plan = actions.plan('install-bash');
    assert.equal(plan.id, '', 'no id means nothing can be executed later');
    assert.equal(plan.available, false);
    assert.match(plan.reason ?? '', /Windows x64/u);
});

test('an available action gets an id and a preview the operator can read', () => {
    const { actions } = fixture();
    const plan = actions.plan('install-bash');
    assert.notEqual(plan.id, '');
    assert.equal(plan.available, true);
    assert.ok(Array.isArray(plan.details) && plan.details.length > 0);
    assert.ok(plan.details.some((line) => /SHA-256/u.test(line)), 'the pin is shown before it is fetched');
});

test('an expired plan is refused before anything runs', async () => {
    let clock = 1000;
    const { actions } = fixture({ now: () => clock });
    const plan = actions.plan('install-bash');
    clock = 1000 + 600_001;
    const result = await actions.execute(plan.id, new AbortController().signal);
    assert.equal(result.status, 'stale');
    assert.equal(result.effectState, 'none', 'a refusal reports no effect, because none was attempted');
});

// The remaining refusal -- "the runtime changed since the preview" -- is not pinned here: its
// trigger is an unowned receipt appearing in the managed store, and fabricating one cheaply enough
// makes the plan stay valid, at which point `execute` really runs the installer. A test that can
// perform the action it is supposed to refuse is worse than a documented gap.

test('an unknown id is stale, not a crash', async () => {
    const { actions } = fixture();
    const result = await actions.execute('no-such-id', new AbortController().signal);
    assert.equal(result.status, 'stale');
});

test('a cancelled signal stops before any effect is attempted', async () => {
    const { actions } = fixture();
    const plan = actions.plan('install-bash');
    assert.notEqual(plan.id, '');
    const controller = new AbortController();
    controller.abort();
    const result = await actions.execute(plan.id, controller.signal);
    assert.equal(result.status, 'cancelled');
    assert.equal(result.effectState, 'none');
});

test('the preview cache stays bounded, so previews cannot pile up', () => {
    const { actions } = fixture();
    for (let index = 0; index < 40; index++) actions.plan('install-bash');
    assert.ok(actions.plans.size <= 16, 'the cache never grows past its bound, got ' + actions.plans.size);
});
