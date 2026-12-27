/**
 * The state card is what a fresh session reads before anything else. If it silently loses its
 * headings or its drift line, it stops being a resume point and becomes another stale document.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');
const card = readFileSync(path.join(root, 'docs', 'STATE.md'), 'utf8');

test('the state card keeps the sections a reader depends on', () => {
    for (const heading of ['## 这是什么', '## 不变量', '## 常用命令', '## 反复踩过的坑 → 谁抓', '## 已关闭（别重做）', '## Next'])
        assert.ok(card.includes(heading), 'missing ' + heading);
    assert.match(card, /^As of: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/m, 'the drift line must stay parseable');
});

test('the brief reports the facts it is trusted for', () => {
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'session-brief.mjs')], { cwd: root, encoding: 'utf8' });
    for (const label of ['head', 'branch', 'uncommitted', 'ledger gates', 'mutations / suites', 'suite stamp', 'workspace gate', 'next items', 'closed items', 'STATE.md'])
        assert.ok(out.includes(label), 'the brief no longer reports ' + label);
    assert.match(out, /ledger gates\s+4 of 4 pass/, 'the brief must run the gates, not assume them');
    assert.match(out, /closed items\s+\d+ recorded/, 'the closed list must be countable, or "already done" stays a memory');
});
