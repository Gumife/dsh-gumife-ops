// commandReview is the CLI wrapper around reviewSnapshot: parse, call, print, and turn any
// failure into one envelope instead of a stack. Its success path needs a live GitHub answer,
// so what is pinned here is the failure shape -- which is what a user actually hits offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { commandReview } from '../../lib/review/cli.js';

/** Capture what the command prints; it writes the envelope to stdout, not to the logger. */
async function run(args) {
    const printed = [];
    const original = console.log;
    console.log = (line) => printed.push(line);
    try {
        const code = await commandReview(args);
        return { code, text: printed.join('\n') };
    }
    finally {
        console.log = original;
    }
}

test('a missing or unexpected subcommand fails with the usage envelope, not a stack', async () => {
    for (const args of [[], ['other'], ['snapshot', 'extra']]) {
        const { code, text } = await run(args);
        assert.equal(code, 1, JSON.stringify(args));
        const envelope = JSON.parse(text);
        assert.equal(envelope.status, 'failed');
        assert.equal(envelope.error.code, 'REVIEW_SNAPSHOT_UNAVAILABLE');
        assert.match(envelope.error.message, /Expected review snapshot --repo/);
    }
});

test('an input the snapshot contract refuses is reported, not thrown', async () => {
    // No --repo at all: reviewSnapshot rejects it, and the wrapper must still print an envelope.
    const { code, text } = await run(['snapshot']);
    assert.equal(code, 1);
    assert.equal(JSON.parse(text).error.code, 'REVIEW_SNAPSHOT_UNAVAILABLE');
});

// Not covered here: the 64 KiB budget branch and the completed-status branch both need a real
// GitHub answer. Testing them would mean faking the network layer that reviewSnapshot already
// fakes internally, which the snapshot test does directly (see review-snapshot.test.mjs).