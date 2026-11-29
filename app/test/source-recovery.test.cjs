const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { RecoveryStore, registerRecoveryHandlers } = require('../main-process/sourceRecovery.js');
const snapshot = (projectPath, text = 'Unsaved main') => ({ projectPath, files: [
    { path: projectPath, relativePath: 'story.ink', text, diskContent: 'Before', selection: { anchor: 3, head: 5 } },
    { path: projectPath && path.resolve(path.dirname(projectPath), '../outside/chapter.ink'), relativePath: '../outside/chapter.ink', text: 'Unsaved include', diskContent: 'Chapter before', selection: { anchor: 1, head: 1 } }
], activePath: '../outside/chapter.ink' });
async function fixture(run) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-recovery-'));
    try { await run(root); } finally { await fs.rm(root, { recursive: true, force: true }); }
}
test('plaintext recovery survives a new host store for saved, external include and untitled buffers', () => fixture(async root => {
    const first = new RecoveryStore(root, { delay: 1 });
    await first.update('saved', snapshot('/project/story.ink'));
    await first.update('untitled', snapshot(null, 'Untitled edits'));
    const restarted = new RecoveryStore(root, { delay: 1 });
    const saved = await restarted.read('newSaved', '/project/story.ink');
    assert.equal(saved.files[0].text, 'Unsaved main'); assert.equal(saved.files[1].relativePath, '../outside/chapter.ink');
    assert.deepEqual(saved.files[0].selection, { anchor: 3, head: 5 });
    assert.equal((await restarted.read('newUntitled', null)).files[0].text, 'Untitled edits');
    assert.equal(await fs.readFile(path.join(root, saved.id + '.json'), 'utf8').then(text => text.includes('Unsaved main')), true);
}));
test('two project windows keep independent records, claims and discard ownership', () => fixture(async root => {
    const store = new RecoveryStore(root, { delay: 1 });
    await store.update('a', snapshot('/project/story.ink', 'Window A'));
    await store.update('b', snapshot('/project/story.ink', 'Window B'));
    await store.discard('a');
    const restart = new RecoveryStore(root, { delay: 1 });
    const record = await restart.read('c', '/project/story.ink');
    assert.equal(record.files[0].text, 'Window B');
    assert.equal(await restart.read('d', '/project/story.ink'), null);
    await restart.discard('d');
    assert.equal((await fs.readdir(root)).filter(name => name.endsWith('.json')).length, 1);
}));
test('recovery storage failure retains the last successful snapshot and reports corruption', () => fixture(async root => {
    const store = new RecoveryStore(root, { delay: 1 }); await store.update('a', snapshot('/project/story.ink', 'Last good'));
    store.io = Object.create(fs); store.io.rename = async () => { throw new Error('storage denied'); };
    await assert.rejects(store.update('a', snapshot('/project/story.ink', 'Failed newer')), /storage denied/);
    const restart = new RecoveryStore(root, { delay: 1 });
    assert.equal((await restart.read('b', '/project/story.ink')).files[0].text, 'Last good');
    await fs.writeFile(path.join(root, 'corrupt.json'), '{invalid');
    await assert.rejects(new RecoveryStore(root).read('c', null), /recovery.*corrupt|corrupt.*recovery/i);
}));
test('explicit discard cancels a pending snapshot and a confirmed save clears only that window', () => fixture(async root => {
    const store = new RecoveryStore(root, { delay: 1000 });
    const pending = store.update('a', snapshot(null)); await store.discard('a'); await pending;
    assert.equal((await fs.readdir(root)).filter(name => name.endsWith('.json')).length, 0);
    await store.update('b', snapshot('/project/story.ink')); // bounded test forces the pending write below
    await store.discard('b');
    assert.equal((await fs.readdir(root)).filter(name => name.endsWith('.json')).length, 0);
}));
test('recovery handlers enforce window/project ownership and reject caller-selected recovery ids', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-recovery-ipc-'));
    try {
        const handlers = new Map(), contents = { mainFrame: {} }, win = { mainInkAbsPath: '/project/story.ink' };
        registerRecoveryHandlers({ handle: (name, fn) => handlers.set(name, fn) }, { directory: root, delay: 1,
            windows: { withWebContents: sender => sender === contents ? win : null } });
        const request = handlers.get('source-recovery'), event = { sender: contents, senderFrame: contents.mainFrame };
        await assert.rejects(request({ ...event, senderFrame: {} }, { action: 'read', projectPath: win.mainInkAbsPath }));
        await assert.rejects(request(event, { action: 'discard', projectPath: '/foreign/story.ink' }));
        await assert.rejects(request(event, { action: 'discard', projectPath: win.mainInkAbsPath, id: 'foreign' }));
    } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('reusing a window for another project preserves its completed recovery record', () => fixture(async root => {
    const store = new RecoveryStore(root, { delay: 1 }); await store.update('window', snapshot('/old/story.ink', 'Old edits'));
    assert.equal(await store.read('window', '/new/story.ink'), null);
    await store.update('window', snapshot('/new/story.ink', 'New edits'));
    const restart = new RecoveryStore(root, { delay: 1 });
    assert.equal((await restart.read('old', '/old/story.ink')).files[0].text, 'Old edits');
    assert.equal((await restart.read('new', '/new/story.ink')).files[0].text, 'New edits');
}));
test('claiming another project flushes its old pending snapshot before changing record identity', () => fixture(async root => {
    const store = new RecoveryStore(root, { delay: 1000 });
    const other = store.update('other', snapshot('/new/story.ink', 'New existing edits')); await store.flush('other'); await other; await store.release('other');
    const pending = store.update('window', snapshot(null, 'Pending untitled edits'));
    const claimed = await store.read('window', '/new/story.ink'); await pending;
    assert.equal(claimed.files[0].text, 'New existing edits');
    const restart = new RecoveryStore(root);
    assert.equal((await restart.read('untitled', null)).files[0].text, 'Pending untitled edits');
    assert.equal((await restart.read('saved', '/new/story.ink')).files[0].text, 'New existing edits');
}));
test('simultaneous window reads claim different matching snapshots', () => fixture(async root => {
    for (const [id, timestamp] of [['a', 2], ['b', 1]]) await fs.writeFile(path.join(root, id + '.json'), JSON.stringify({ ...snapshot('/project/story.ink', id), id, timestamp, version: 1 }));
    const store = new RecoveryStore(root);
    const records = await Promise.all([store.read('one', '/project/story.ink'), store.read('two', '/project/story.ink')]);
    assert.equal(new Set(records.map(record => record.id)).size, 2);
}));
test('a corrupt unrelated snapshot does not hide a valid matching project recovery', () => fixture(async root => {
    await fs.writeFile(path.join(root, 'a-corrupt.json'), '{broken');
    await fs.writeFile(path.join(root, 'valid.json'), JSON.stringify({ ...snapshot('/project/story.ink'), id: 'valid', timestamp: 1, version: 1 }));
    assert.equal((await new RecoveryStore(root).read('one', '/project/story.ink')).id, 'valid');
    assert.equal(await fs.readFile(path.join(root, 'a-corrupt.json'), 'utf8'), '{broken');
}));
test('renderer termination releases a completed checkpoint for another window while the old window stays open', () => fixture(async root => {
    const { EventEmitter } = require('node:events');
    const a = new EventEmitter(), b = new EventEmitter(); a.mainFrame = {}; b.mainFrame = {};
    const handlers = new Map(), wins = new Map([[a, { mainInkAbsPath: null }], [b, { mainInkAbsPath: null }]]);
    registerRecoveryHandlers({ handle: (name, fn) => handlers.set(name, fn) }, { directory: root, delay: 1, windows: { withWebContents: sender => wins.get(sender) } });
    const request = handlers.get('source-recovery');
    await request({ sender: a, senderFrame: a.mainFrame }, { action: 'update', projectPath: null, snapshot: snapshot(null) });
    a.emit('render-process-gone'); await new Promise(resolve => setImmediate(resolve));
    const record = await request({ sender: b, senderFrame: b.mainFrame }, { action: 'read', projectPath: null });
    assert.equal(record.files[0].text, 'Unsaved main'); assert.equal(wins.has(a), true);
}));
