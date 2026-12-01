const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { waitForStoryRecording } = require('./e2e/story-assets.cjs');

test('bindings polling retries missing files but preserves text checks and real read errors', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'inkelos-bindings-poll-'));
    const file = path.join(folder, 'story-assets.json');
    const page = { waitForFunction: (predicate, args) => predicate(args) };
    const poll = () => waitForStoryRecording(page, folder, 'greeting', 'New words.');
    try {
        assert.equal(poll(), false);
        fs.writeFileSync(file, JSON.stringify({ audio: { greeting: { text: 'Old words.' } } }));
        assert.equal(poll(), false);
        fs.writeFileSync(file, JSON.stringify({ audio: { greeting: { text: 'New words.' } } }));
        assert.equal(poll(), true);
        fs.writeFileSync(file, '{invalid json'); assert.throws(poll, SyntaxError);
        fs.unlinkSync(file); fs.mkdirSync(file); assert.throws(poll);
    } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
