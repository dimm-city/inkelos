const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Compiler } = require('inkjs/full');
const { collectLines } = require('../narration');
const { generateNarration } = require('../main-process/narration');
const { createNarrationProvider } = require('../main-process/narrationProvider');
function compiled(source) { return JSON.parse(new Compiler(source).Compile().ToJson()); }
function wav() {
    const b = Buffer.alloc(46); b.write('RIFF'); b.writeUInt32LE(38, 4); b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24);
    b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(2, 40); return b;
}
async function fixture(run) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-narration-'));
    try { await run(root); } finally { await fs.rm(root, { recursive: true, force: true }); }
}
const source = '# voice: samantha\nVAR coins = 0\nHello. # id: greeting\n* [One]\n  ~ coins = 1\n  -> balance\n* [Two]\n  ~ coins = 2\n  -> balance\n=== balance ===\nYou have {coins} coins. # id: balance # narration: dynamic # voice: sadie\n-> END\n';
test('extracts emitted voices and allows dynamic variations while rejecting ambiguous static recordings', async () => {
    const lines = await collectLines(compiled(source));
    assert.equal(lines.filter(line => line.narration === 'dynamic').length, 1);
    assert.equal(lines.find(line => line.id === 'balance').voice, 'sadie');
    await assert.rejects(collectLines(compiled(source.replace(' # narration: dynamic', ''))), /dynamic/i);
    await assert.rejects(collectLines(compiled(source.replace(' # id: greeting', ''))), /stable.*id/i);
});
test('generates only missing/changed clips, preserves files on failure, and exports no provider credentials', () => fixture(async root => {
    const calls = [], provider = { endpoint: 'https://speech.example/v1/audio/speech', model: 'tts', key: 'private-key' };
    const request = async (_, line) => { calls.push([line.text, line.voice]); return wav(); };
    let result = await generateNarration(root, compiled(source), { provider, request });
    assert.equal(result.generated, 1); assert.equal(result.dynamic, 1); assert.deepEqual(calls, [['Hello.', 'samantha']]);
    result = await generateNarration(root, compiled(source), { provider, request }); assert.equal(result.generated, 0);
    await generateNarration(root, compiled(source.replace('Hello.', 'Welcome.')), { provider, request });
    assert.deepEqual(calls.at(-1), ['Welcome.', 'samantha']);
    const before = await fs.readFile(path.join(root, 'story-assets.json'));
    await assert.rejects(generateNarration(root, compiled(source.replace('Hello.', 'Changed.')), { provider, request: async () => { throw Error('offline'); } }), /offline/);
    assert.deepEqual(await fs.readFile(path.join(root, 'story-assets.json')), before);
    const assets = JSON.parse(before); assert.equal(assets.audio.greeting.text, 'Welcome.'); assert.equal(assets.audio.balance, undefined);
    assert.equal(before.includes(Buffer.from('private-key')), false); assert.equal(before.includes(Buffer.from('speech.example')), false);
    assert((await fs.readFile(path.join(root, 'story-assets.js'), 'utf8')).startsWith('window.storyAssets='));
}));
test('approval cancellation, source cancellation and symlinks cannot replace working recordings', () => fixture(async root => {
    const provider = { endpoint: 'https://speech.example', model: 'tts', key: '' }, request = async () => wav();
    await generateNarration(root, compiled(source), { provider, request });
    const before = await fs.readFile(path.join(root, 'story-assets.json'));
    const skipped = await generateNarration(root, compiled(source.replace('Hello.', 'Changed.')), { provider, request, approve: async () => false });
    assert.equal(skipped.canceled, true);
    const controller = new AbortController();
    await assert.rejects(generateNarration(root, compiled(source.replace('Hello.', 'Changed.')), { provider, signal: controller.signal, request: async () => { controller.abort(); return wav(); } }), /abort/i);
    assert.deepEqual(await fs.readFile(path.join(root, 'story-assets.json')), before);
    await fs.unlink(path.join(root, 'audio/greeting.wav')); await fs.symlink(path.join(root, 'story-assets.json'), path.join(root, 'audio/greeting.wav'));
    await assert.rejects(generateNarration(root, compiled(source), { provider, request }), /symlink/i);
}));
test('provider settings are installation-local and never expose decrypted credentials to the renderer', async () => {
    let saved = {}; const safeStorage = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async text => Buffer.from('encrypted:' + text), decryptStringAsync: async bytes => ({ result: bytes.toString().slice(10) }) };
    const store = createNarrationProvider({ read: () => saved, write: value => { saved = value; }, safeStorage });
    await store.save({ endpoint: 'https://speech.example', model: 'tts', key: 'secret', rememberKey: true });
    assert(!JSON.stringify(saved).includes('"key":"secret"')); assert.equal((await store.credentials()).key, 'secret');
    assert.equal(store.publicSettings().hasKey, true); assert.equal(store.publicSettings().key, undefined);
    await store.save({ endpoint: 'https://speech.example', model: 'new-model', key: '', rememberKey: true });
    assert.equal((await store.credentials()).key, 'secret');
    safeStorage.isAsyncEncryptionAvailable = async () => false;
    await assert.rejects(store.save({ endpoint: 'https://speech.example', model: 'tts', key: 'new-secret', rememberKey: true }), /session/i);
    await store.save({ endpoint: 'https://speech.example', model: 'tts', key: 'session-secret', rememberKey: false });
    assert.equal((await store.credentials()).key, 'session-secret'); assert(!saved.encryptedKey);
});

test('a failed multi-clip batch publishes nothing and a model change invalidates recordings', () => fixture(async root => {
    const provider = { endpoint: 'https://speech.example', model: 'first', key: '' };
    const story = compiled('# voice: samantha\nHello. # id: hello\nSecond. # id: second # voice: sadie\n-> END\n');
    await generateNarration(root, story, { provider, request: async () => wav() });
    const before = await fs.readFile(path.join(root, 'story-assets.json'));
    let calls = 0;
    await assert.rejects(generateNarration(root, story, { provider: { ...provider, model: 'second' }, request: async () => { if (++calls === 2) throw Error('second request failed'); return wav(); } }), /second request failed/);
    assert.equal(calls, 2); assert.deepEqual(await fs.readFile(path.join(root, 'story-assets.json')), before);
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.narration-stage-')), false);
    await fs.mkdir(path.join(root, 'story-assets.js.backup')); await fs.unlink(path.join(root, 'story-assets.js')); await fs.rename(path.join(root, 'story-assets.js.backup'), path.join(root, 'story-assets.js'));
    await assert.rejects(generateNarration(root, story, { provider, request: async () => { throw Error('must not request'); } }), /regular file/);
}));
test('speech requests preserve exact payloads, refuse redirects and hide endpoint error details', async () => {
    const { requestSpeech } = require('../main-process/narration'), original = global.fetch;
    const provider = { endpoint: 'https://speech.example/private', model: 'tts', key: 'secret' };
    try {
        global.fetch = async (url, options) => {
            assert.equal(url, provider.endpoint); assert.equal(options.redirect, 'error');
            assert.equal(options.headers.Authorization, 'Bearer secret');
            assert.deepEqual(JSON.parse(options.body), { model: 'tts', voice: 'sadie', input: 'Exact words.', response_format: 'wav' });
            return new Response(wav(), { status: 200 });
        };
        assert.deepEqual(await requestSpeech(provider, { id: 'line', text: 'Exact words.', voice: 'sadie' }), wav());
        global.fetch = async () => { throw Error('secret https://speech.example/private'); };
        await assert.rejects(requestSpeech(provider, { id: 'line' }), error => !error.message.includes('secret') && !error.message.includes('speech.example') && !error.cause);
        global.fetch = async () => { throw Error('HTTP secret https://speech.example/private'); };
        await assert.rejects(requestSpeech(provider, { id: 'line' }), error => !error.message.includes('secret') && !error.message.includes('speech.example') && !error.cause);
        global.fetch = async () => new Response('secret error body', { status: 401 });
        await assert.rejects(requestSpeech(provider, { id: 'line' }), /HTTP 401/);
    } finally { global.fetch = original; }
});
test('narration IPC enforces project ownership and saved manual policy before compilation or requests', async () => fixture(async root => {
    const { registerNarrationHandlers } = require('../main-process/narration'), handlers = new Map(), events = new Map();
    const sender = { mainFrame: {} }, win = { mainInkAbsPath: path.join(root, 'story.ink'), settings: {} };
    await fs.writeFile(path.join(root, 'story.settings.json'), JSON.stringify({ narration: { onSave: 'manual' } }));
    registerNarrationHandlers({ handle: (key, fn) => handlers.set(key, fn), on: (key, fn) => events.set(key, fn) }, {
        windows: { withWebContents: value => value === sender ? win : null },
        compiler: { getExportArtifact: () => { throw Error('no completed artifact'); } },
        provider: { publicSettings: () => ({ endpoint: 'https://speech.example' }) }, dialog: {}
    });
    const event = { sender, senderFrame: sender.mainFrame };
    for (const name of ['narration-settings', 'narration-provider-save', 'narration-policy-save', 'narration-generate']) {
        await assert.rejects(async () => handlers.get(name)({ ...event, senderFrame: {} }, {}), /main frame/);
        await assert.rejects(async () => handlers.get(name)({ sender: {} }, {}), /main frame/);
    }
    assert.deepEqual(await handlers.get('narration-generate')(event, { automatic: true }), { skipped: true });
    await assert.rejects(handlers.get('narration-generate')(event, { automatic: false }), /completed artifact/);
    assert.doesNotThrow(() => events.get('narration-cancel')({ sender: {} }));
}));
