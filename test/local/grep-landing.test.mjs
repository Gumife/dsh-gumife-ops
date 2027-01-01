/** The hit window a grep leaves behind for a later inspect of the same file. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { landedArgs, noteHits, PAD_LINES, TTL_MS } from '../../lib/execution/grep-landing.js';

const cwd = 'E:/work';

test('a whole-file inspect of a grepped file reads the hit window', () => {
    const session = 'grep-landing-1';
    noteHits(session, [{ path: 'E:/work/src/a.js', line: 120 }]);
    const args = landedArgs(session, 'inspect_local_file', { path: 'src/a.js' }, cwd);
    assert.equal(args.offset, 120 - PAD_LINES);
    assert.equal(args.limit, PAD_LINES * 2 + 1);
});

test('an explicit offset or limit is honoured, and a hex read is left alone', () => {
    const session = 'grep-landing-2';
    noteHits(session, [{ path: 'E:/work/src/a.js', line: 120 }]);
    const asked = { path: 'src/a.js', offset: 1, limit: 10 };
    assert.equal(landedArgs(session, 'inspect_local_file', asked, cwd), asked);
    const hex = { path: 'src/a.js', view: 'hex' };
    assert.equal(landedArgs(session, 'inspect_local_file', hex, cwd), hex);
});

test('a file grep never named is read from the top', () => {
    const session = 'grep-landing-3';
    noteHits(session, [{ path: 'E:/work/src/a.js', line: 120 }]);
    const other = { path: 'src/b.js' };
    assert.equal(landedArgs(session, 'inspect_local_file', other, cwd), other);
    assert.equal(landedArgs('another-session', 'inspect_local_file', { path: 'src/a.js' }, cwd).offset, undefined);
});

test('the window expires after its TTL and the first cluster decides it', () => {
    const session = 'grep-landing-4';
    noteHits(session, [{ path: 'E:/work/src/a.js', line: 120 }, { path: 'E:/work/src/a.js', line: 900 }], 1000);
    const args = landedArgs(session, 'inspect_local_file', { path: 'src/a.js' }, cwd, 1000);
    assert.equal(args.offset, 120 - PAD_LINES);
    assert.equal(landedArgs(session, 'inspect_local_file', { path: 'src/a.js' }, cwd, 1000 + TTL_MS + 1).offset, undefined);
});