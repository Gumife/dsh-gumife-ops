/**
 * `diagnose` is what the row page shows when the operator asks why their tools are missing.
 * Its first answer is the cheapest and the most common: the host tools service is not there at
 * all. That branch is reachable with a two-line fake context, and it was unobserved -- the whole
 * 206-line module had no mutant, and the deeper checks sit behind `selected` (they need a real
 * integration binding), so this file is tested where it can be and left in the inventory where
 * it cannot.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnose } from '../../lib/integration/diagnostics.js';

const agent = { session: { id: 'session-1' }, model: { current: () => ({ provider: 'diagnostic', model: 'diagnostic' }) } };
const context = (get) => ({ get, root: {} });

test('a host without a tools service is reported as a high, verified finding', async () => {
    const receipt = await diagnose(context(() => undefined), agent);
    assert.equal(receipt.state, 'not-selected');
    assert.equal(receipt.issues.length, 1);
    const [issue] = receipt.issues;
    assert.equal(issue.code, 'ADMISSION_UNAVAILABLE');
    assert.equal(issue.severity, 'high');
    assert.equal(issue.locator, 'host:tools.resolve');
    assert.equal(issue.verified, true);
    assert.match(issue.current, /host tools service is unavailable/u);
    assert.match(issue.suggested, /tools service/u, 'a refusal has to say what to turn on');
});

test('the receipt says which version of the diagnosis it is', async () => {
    const receipt = await diagnose(context(() => undefined), agent);
    assert.equal(receipt.receipt.version, 1);
    assert.ok(typeof receipt.receipt.checkedAt === 'string' && receipt.receipt.checkedAt.length > 0);
    assert.deepEqual(receipt.tools, [], 'nothing was admitted, so nothing is listed');
    assert.deepEqual(receipt.external, []);
});

test('a tools service that answers cleanly leaves no findings at all', async () => {
    const tools = { schemas: [], get: () => undefined, restrict: () => {}, guard: () => {}, executable: () => true };
    const receipt = await diagnose(context((name) => (name === 'tools' ? tools : undefined)), agent);
    assert.deepEqual(receipt.issues, [], 'an empty but answering service is not a finding');
    assert.equal(receipt.state, 'not-selected');
});
