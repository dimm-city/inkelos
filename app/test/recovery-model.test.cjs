const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { createSourceRecovery } = require('../renderer/sourceRecovery.js');
function fixture(record, error = null) {
    const calls = [], available = [], errors = [];
    const file = { rel: 'story.ink', text: 'Disk now', diskContent: 'Disk now', hasUnsavedChanges: false, loadGeneration: 0,
        absolutePath: () => '/story/story.ink', relativePath() { return this.rel; }, filename() { return this.rel; },
        getValue() { return this.text; }, notifyPersistence() {}, symbols: { parse() {} },
        document: { state: { selection: { main: { anchor: 0, head: 0 } }, doc: { length: 8 } },
            setValue(text) { file.text = text; this.state.doc.length = text.length; }, dispatch(spec) { this.state.selection.main = spec.selection; } },
        reconcileDisk: async () => {} };
    const project = { mainInk: file, activeInkFile: file, files: [file], saveActive: false,
        createInkFile(name) { const copy = { ...file, rel: name }; this.files.push(copy); return copy; },
        showInkFile(name) { this.activeInkFile = this.files.find(file => file.relativePath() === name) || this.mainInk; },
        refreshUnsavedChanges() { this.hasUnsavedChanges = this.files.some(file => file.hasUnsavedChanges); } };
    const ipc = { invoke: async (name, request) => { calls.push([name, request]); if (request.action === 'read') { if (error) throw error; return record; } } };
    const timers = new Map(); let timerId = 0;
    const recovery = createSourceRecovery(project, ipc, { available: value => available.push(value), error: value => errors.push(value) }, {
        schedule(callback) { timers.set(++timerId, callback); return timerId; }, cancel(id) { timers.delete(id); }
    });
    return { file, project, recovery, calls, available, errors, flush() { const callbacks = [...timers.values()]; timers.clear(); for (const callback of callbacks) callback(); } };
}
const record = { version: 1, timestamp: 1, projectPath: '/story/story.ink', activePath: 'story.ink', files: [
    { path: '/story/story.ink', main: true, relativePath: 'story.ink', text: 'Recovered edits', diskContent: 'Earlier disk', selection: { anchor: 2, head: 3 } }
] };
test('recovery waits for explicit Restore, then restores dirty text/selection and surfaces changed disk', async () => {
    const f = fixture(record); await f.recovery.start();
    assert.equal(f.file.text, 'Disk now'); assert.equal(f.available[0].fileCount, 1);
    f.recovery.changed(); assert.equal(f.calls.filter(([, req]) => req.action === 'update').length, 0);
    await f.recovery.restore();
    assert.equal(f.file.text, 'Recovered edits'); assert.equal(f.file.hasUnsavedChanges, true);
    assert.equal(f.file.externalConflict.content, 'Disk now'); assert.equal(f.file.diskContent, 'Earlier disk');
    assert.deepEqual(f.file.document.state.selection.main, { anchor: 2, head: 3 });
    assert.equal(f.calls.some(([name]) => name === 'save-source'), false);
    assert.equal(f.available.at(-1), null);
});
test('Discard recovery does not change open buffers, and confirmed Save clears recovery only after success', async () => {
    const f = fixture(record); await f.recovery.start(); await f.recovery.discard();
    assert.equal(f.file.text, 'Disk now'); assert.equal(f.calls.at(-1)[1].action, 'discard');
    f.file.text = 'Edited'; f.file.hasUnsavedChanges = true; f.recovery.changed(); f.flush(); await Promise.resolve();
    assert.equal(f.calls.at(-1)[1].snapshot.files[0].text, 'Edited');
    await f.recovery.saved(); assert.equal(f.calls.at(-1)[1].action, 'discard');
});
test('recovery storage errors remain visible without blocking editing, and disposed reads cannot offer prompts', async () => {
    const f = fixture(null, new Error('Recovery storage denied')); await f.recovery.start();
    assert.match(f.errors.at(-1), /storage denied/); f.file.hasUnsavedChanges = true;
    f.recovery.changed(); f.flush(); await Promise.resolve(); assert.equal(f.calls.at(-1)[1].action, 'update');
    const g = fixture(record); const starting = g.recovery.start(); g.recovery.dispose(); await starting;
    assert.deepEqual(g.available, []);
});

test('recovery captures the latest buffers once per burst and cancels pending capture on save or dispose', async () => {
    const f = fixture(null); await f.recovery.start(); f.file.hasUnsavedChanges = true;
    f.recovery.changed(); f.file.text = 'Latest edit'; f.recovery.changed();
    assert.equal(f.calls.filter(([, request]) => request.action === 'update').length, 0);
    f.flush(); assert.equal(f.calls.filter(([, request]) => request.action === 'update').length, 1);
    assert.equal(f.calls.at(-1)[1].snapshot.files[0].text, 'Latest edit');
    f.recovery.changed(); await f.recovery.saved(); f.flush();
    assert.equal(f.calls.filter(([, request]) => request.action === 'update').length, 1);
    f.recovery.changed(); f.recovery.dispose(); f.flush();
    assert.equal(f.calls.filter(([, request]) => request.action === 'update').length, 1);
});
test('discarding an older recovery snapshot starts protecting current dirty buffers', async () => {
    const f = fixture(record); await f.recovery.start(); f.file.text = 'Current new edits'; f.file.hasUnsavedChanges = true;
    f.recovery.changed(); await f.recovery.discard(); f.flush();
    assert.equal(f.calls.at(-1)[1].action, 'update');
    assert.equal(f.calls.at(-1)[1].snapshot.files[0].text, 'Current new edits');
});
test('restoring only an inactive include notifies the project file-change path for recompilation', async () => {
    const includeRecord = { ...record, activePath: 'story.ink', files: [{ ...record.files[0], main: false, relativePath: 'chapter.ink', path: '/story/chapter.ink' }] };
    const f = fixture(includeRecord); let edits = 0;
    const include = { ...f.file, rel: 'chapter.ink', events: { fileChanged: () => edits++ },
        document: { ...f.file.document, setValue() {} } };
    f.project.files.push(include); await f.recovery.start(); await f.recovery.restore();
    assert.equal(edits, 1); assert.equal(include.hasUnsavedChanges, true); assert.equal(f.project.activeInkFile, f.file);
});
test('discarding the final dirty buffer clears its completed checkpoint without touching an offered recovery', async () => {
    const f = fixture(null); await f.recovery.start(); f.file.hasUnsavedChanges = true;
    f.recovery.changed(); f.flush(); await Promise.resolve();
    assert.equal(f.calls.at(-1)[1].action, 'update');
    f.file.hasUnsavedChanges = false; f.recovery.changed(); f.flush(); await Promise.resolve();
    assert.equal(f.calls.at(-1)[1].action, 'discard');
    const offered = fixture(record); await offered.recovery.start(); offered.recovery.changed(); offered.flush();
    assert.equal(offered.calls.some(([, request]) => request.action === 'discard'), false);
});
