const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { InkMode } = require('../renderer/inkLanguage.js');
async function fileFixture(run) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'inky-save-model-'));
    const target = path.join(root, 'story.ink'); await fsp.writeFile(target, 'Before\r\n');
    const filename = path.join(__dirname, '../renderer/inkFile.js'), realRequire = createRequire(filename), requests = [];
    let respond = async request => ({ status: 'saved', path: request.path, diskContent: request.content });
    const context = { exports: {}, console, require(name) {
        if (name === 'electron') return { ipcRenderer: { invoke: async (name, request) => { requests.push([name, request]); return respond(request); } } };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    let file;
    try {
        await new Promise((resolve, reject) => { file = new context.exports.InkFile(target, null, false, new InkMode(), {
            fileChanged() {}, includesChanged() {}, diskLoaded: resolve, loadError: reject, persistenceChanged() {}
        }); });
        await run({ file, requests, target, respond: handler => { respond = handler; } });
    } finally { file?.dispose(); await fsp.rm(root, { recursive: true, force: true }); }
}
test('failed source saves retain dirty edits and report the file without touching disk in the renderer', () => fileFixture(async f => {
    f.file.setValue('Mine\r\n'); f.respond(async () => ({ status: 'failed', message: 'Permission denied' }));
    const success = await new Promise(resolve => f.file.save(resolve));
    assert.equal(success, false); assert.equal(f.file.hasUnsavedChanges, true);
    assert.equal(await fsp.readFile(f.target, 'utf8'), 'Before\r\n');
    assert.equal(f.requests[0][0], 'save-source'); assert.equal(f.file.saveState, 'failed');
    assert.match(f.file.saveError, /Permission denied/);
}));
test('edits made during a source save remain dirty, and disposed completion cannot publish new state', () => fileFixture(async f => {
    let finish;
    f.respond(request => new Promise(resolve => { finish = () => resolve({ status: 'saved', path: request.path, diskContent: request.content }); }));
    f.file.setValue('First\r\n'); const saving = f.file.save();
    await Promise.resolve();
    assert.equal(typeof finish, 'function'); assert.equal(f.file.saveState, 'saving');
    f.file.setValue('Newer\r\n'); finish(); await saving;
    assert.equal(f.file.hasUnsavedChanges, true); assert.equal(f.file.diskContent, 'First\r\n');
    assert.equal(f.file.saveState, 'dirty');
    const late = f.file.save(); await Promise.resolve(); f.file.dispose(); finish();
    assert.equal(await late, false); assert.equal(f.file.diskContent, 'First\r\n');
}));
test('source save conflicts are explicit even without browser preview and require a decision', () => fileFixture(async f => {
    f.file.setValue('Mine'); f.respond(async () => ({ status: 'conflict', diskContent: 'External', message: 'Changed on disk' }));
    assert.equal(await f.file.save(), false); assert.equal(f.file.hasUnsavedChanges, true);
    assert.equal(f.file.saveState, 'conflict'); assert.equal(f.file.diskContent, 'Before\r\n');
    assert.equal(f.file.externalConflict.content, 'External');
    f.file.keepLocalChanges(); assert.equal(f.file.diskContent, 'External'); assert.equal(f.file.hasUnsavedChanges, true);
    assert.equal(f.file.externalConflict, null);
}));
test('an untitled existing-file conflict retains the chosen destination for an explicit Keep then Save', () => fileFixture(async f => {
    f.file.projectDir = null; f.file.relPath = 'Untitled.ink'; f.file.diskContent = null; f.file.setValue('Mine');
    f.respond(async () => ({ status: 'conflict', path: f.target, diskContent: 'Existing', message: 'Changed on disk' }));
    assert.equal(await f.file.save(), false); f.file.keepLocalChanges();
    f.respond(async request => ({ status: 'saved', path: request.path, diskContent: request.content }));
    assert.equal(await f.file.save(), true);
    assert.equal(f.requests[1][1].path, f.target); assert.equal(f.file.absolutePath(), f.target);
}));
test('canceling an untitled save leaves a dirty buffer without a spurious disk-read failure', () => fileFixture(async f => {
    f.file.projectDir = null; f.file.diskContent = null; f.file.setValue('Untitled edits');
    f.respond(async () => ({ status: 'canceled' }));
    assert.equal(await f.file.save(), false); await f.file.reconcileDisk();
    assert.equal(f.file.saveState, 'dirty'); assert.equal(f.file.saveError, null);
}));
test('a delayed disk load cannot replace edits made while it was reading', () => fileFixture(async f => {
    const originalRead = fs.readFile; let finish, started;
    const reading = new Promise(resolve => { started = resolve; });
    fs.readFile = (name, encoding, callback) => { if (name === f.target) { finish = callback; started(); } else originalRead(name, encoding, callback); };
    try {
        const loaded = new Promise(resolve => f.file.tryLoadFromDisk(resolve)); await reading;
        f.file.setValue('Typed while loading'); finish(null, 'Disk newer'); await loaded;
        assert.equal(f.file.getValue(), 'Typed while loading'); assert.equal(f.file.hasUnsavedChanges, true);
        assert.equal(f.file.externalConflict.content, 'Disk newer'); assert.equal(f.file.isLoading, false);
    } finally { fs.readFile = originalRead; }
}));
test('external deletion of a clean main source protects its remaining buffer as dirty recovery work', () => fileFixture(async f => {
    assert.equal(f.file.hasUnsavedChanges, false); await fsp.unlink(f.target); await f.file.reconcileDisk();
    assert.equal(f.file.hasUnsavedChanges, true); assert.equal(f.file.externalConflict.deleted, true);
    assert.equal(f.file.saveState, 'conflict'); assert.equal(f.file.getValue(), 'Before\r\n');
}));
