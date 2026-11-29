const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { saveSource, registerSourcePersistenceHandlers } = require('../main-process/sourcePersistence.js');
async function fixture(run) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-source-save-'));
    try { await run(root); } finally { await fs.rm(root, { recursive: true, force: true }); }
}
test('source save preserves line endings, BOM, permissions and source symlinks', () => fixture(async root => {
    const file = path.join(root, 'story.ink'); await fs.writeFile(file, '\ufeffOld\r\n'); await fs.chmod(file, 0o640);
    const link = path.join(root, 'linked.ink'); await fs.symlink(file, link);
    const result = await saveSource({ path: link, content: 'New\r\n', expectedDiskContent: 'Old\r\n' });
    assert.equal(result.status, 'saved'); assert.equal(result.path, link);
    assert.equal(await fs.readFile(file, 'utf8'), '\ufeffNew\r\n');
    assert((await fs.lstat(link)).isSymbolicLink());
    if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o640);
    assert.deepEqual((await fs.readdir(root)).sort(), ['linked.ink', 'story.ink']);
}));
test('source save refuses external changes and deletions, and accepts identical disk content', () => fixture(async root => {
    const file = path.join(root, 'story.ink'); await fs.writeFile(file, 'External');
    const conflict = await saveSource({ path: file, content: 'Mine', expectedDiskContent: 'Before' });
    assert.equal(conflict.status, 'conflict'); assert.equal(conflict.diskContent, 'External');
    assert.equal(await fs.readFile(file, 'utf8'), 'External');
    await fs.unlink(file);
    assert.equal((await saveSource({ path: file, content: 'Mine', expectedDiskContent: 'Before' })).status, 'conflict');
    await fs.writeFile(file, 'Mine');
    assert.equal((await saveSource({ path: file, content: 'Mine', expectedDiskContent: 'Before' })).status, 'saved');
}));
test('source save cleans temporary files and preserves the original after replacement failure', () => fixture(async root => {
    const file = path.join(root, 'story.ink'); await fs.writeFile(file, 'Before');
    const io = Object.create(fs); io.rename = async () => { throw Object.assign(new Error('replacement denied'), { code: 'EACCES' }); };
    const result = await saveSource({ path: file, content: 'Mine', expectedDiskContent: 'Before' }, io);
    assert.equal(result.status, 'failed'); assert.match(result.message, /replacement denied/);
    assert.equal(await fs.readFile(file, 'utf8'), 'Before'); assert.deepEqual(await fs.readdir(root), ['story.ink']);
}));
test('source save detects a disk edit made while staging the replacement', () => fixture(async root => {
    const file = path.join(root, 'story.ink'); await fs.writeFile(file, 'Before');
    const io = Object.create(fs); io.writeFile = async (...args) => { await fs.writeFile(...args); await fs.writeFile(file, 'Racing external edit'); };
    const result = await saveSource({ path: file, content: 'Mine', expectedDiskContent: 'Before' }, io);
    assert.equal(result.status, 'conflict'); assert.equal(await fs.readFile(file, 'utf8'), 'Racing external edit');
    assert.deepEqual(await fs.readdir(root), ['story.ink']);
}));
test('source save reports directory errors and can create new external include directories', () => fixture(async root => {
    assert.equal((await saveSource({ path: root, content: 'Mine', expectedDiskContent: null })).status, 'failed');
    const file = path.join(root, 'outside', 'chapter.ink');
    assert.equal((await saveSource({ path: file, content: 'New', expectedDiskContent: null })).status, 'saved');
    assert.equal(await fs.readFile(file, 'utf8'), 'New');
}));
test('source save native picker cancellation is explicit and actions require their project main frame', async () => {
    const handlers = new Map(), contents = { mainFrame: {} }, win = { mainInkAbsPath: null, browserWindow: {} };
    registerSourcePersistenceHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
        windows: { withWebContents: sender => sender === contents ? win : null },
        dialog: { showSaveDialog: async () => ({ canceled: true }) }
    });
    const save = handlers.get('save-source'), event = { sender: contents, senderFrame: contents.mainFrame };
    assert.deepEqual(await save(event, { projectPath: null, path: null, content: 'Draft', expectedDiskContent: null }), { status: 'canceled' });
    await assert.rejects(save({ ...event, senderFrame: {} }, { content: 'X' }));
    await assert.rejects(save(event, { projectPath: '/foreign/story.ink', path: '/foreign/story.ink', content: 'X', expectedDiskContent: null }));
});
test('repointing a source symlink during staging cannot overwrite its old target', () => fixture(async root => {
    const first = path.join(root, 'first.ink'), second = path.join(root, 'second.ink'), link = path.join(root, 'story.ink');
    await fs.writeFile(first, 'Before'); await fs.writeFile(second, 'Other'); await fs.symlink(first, link);
    const io = Object.create(fs); io.writeFile = async (...args) => { await fs.writeFile(...args); await fs.unlink(link); await fs.symlink(second, link); };
    const result = await saveSource({ path: link, content: 'Mine', expectedDiskContent: 'Before' }, io);
    assert.equal(result.status, 'conflict'); assert.equal(await fs.readFile(first, 'utf8'), 'Before'); assert.equal(await fs.readFile(second, 'utf8'), 'Other');
}));
test('two project windows serialize saves to the same canonical source, including symlink aliases', async () => {
    const handlers = new Map(), a = { mainFrame: {} }, b = { mainFrame: {} }, canonical = '/project/story.ink';
    let disk = 'Before', reads = 0, release, staged;
    const waiting = new Promise(resolve => { staged = resolve; }), gate = new Promise(resolve => { release = resolve; });
    const temporary = new Map(); let first = true;
    const io = { realpath: async () => canonical, stat: async () => ({ isFile: () => true, mode: 0o644 }), access: async () => {},
        readFile: async () => { reads++; return disk; }, mkdir: async () => {}, chmod: async () => {},
        writeFile: async (name, text) => { temporary.set(name, text); if (first) { first = false; staged(); await gate; } },
        rename: async name => { disk = temporary.get(name); temporary.delete(name); }, unlink: async name => temporary.delete(name) };
    registerSourcePersistenceHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
        windows: { withWebContents: sender => sender === a || sender === b ? { mainInkAbsPath: canonical } : null }, dialog: {}, io
    });
    const save = handlers.get('save-source');
    const firstSave = save({ sender: a, senderFrame: a.mainFrame }, { projectPath: canonical, path: canonical, content: 'Window A', expectedDiskContent: 'Before' });
    await waiting;
    const beforeSecond = reads;
    const secondSave = save({ sender: b, senderFrame: b.mainFrame }, { projectPath: canonical, path: '/project/alias.ink', content: 'Window B', expectedDiskContent: 'Before' });
    let failure;
    try { await new Promise(resolve => setImmediate(resolve)); assert.equal(reads, beforeSecond, 'another app window must wait before reading the shared disk baseline'); }
    catch (error) { failure = error; }
    finally { release(); }
    const results = await Promise.all([firstSave, secondSave]);
    if (failure) throw failure;
    assert.equal(results[0].status, 'saved'); assert.equal(results[1].status, 'conflict'); assert.equal(disk, 'Window A');
});
