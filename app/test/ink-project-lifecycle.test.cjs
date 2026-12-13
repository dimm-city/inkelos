const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function fixture(response = 2, watch) {
    const filename = path.join(__dirname, '../renderer/inkProject.js'), realRequire = createRequire(filename), sent = [];
    const view = { saves: 0, setFiles() {}, setMainInkFilename() {}, saveCursorPos() { view.saves++; }, restoreCursorPos() {} };
    const context = { exports: {}, console, clearTimeout, setTimeout, require(name) {
        if (name === 'electron') return { ipcRenderer: { on() {}, send: (...args) => sent.push(args), invoke: async () => ({ response }) } };
        if (name === 'chokidar' && watch) return { watch };
        if (name === './editorView.js') return { EditorView: view };
        if (name === './navView.js') return { NavView: view };
        if (['./playerView.js', './inkFile.js', './liveCompiler.js'].includes(name)) return {};
        if (name === './i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const Project = context.exports.InkProject, project = Object.create(Project.prototype);
    return { Project, project, sent, view };
}
test('the source watcher prunes temporary narration folders while retaining source and project settings', () => {
    let options;
    const watcher = { on() { return this; } };
    const { project } = fixture(2, (_root, value) => { options = value; return watcher; });
    project.mainInk = { projectDir: '/story' }; project.startFileWatching();
    assert(options.ignored, 'Temporary narration trees must be excluded before watches are created');
    for (const file of ['/story/.narration-stage-abc', '/story/.narration-stage-abc/story-assets.json', 'C:\\story\\.narration-stage-abc\\story-assets.json']) assert(options.ignored(file));
    for (const file of ['/story/story.ink', '/story/chapter/scene.ink', '/story/story.settings.json', '/story/story.narration.json']) assert.equal(options.ignored(file), false);
});
test('real source watching skips narration staging trees and still reloads edited Ink', async function() {
    this.timeout(10000);
    const os = require('node:os'), chokidar = require('chokidar');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkelos-watch-')), source = path.join(root, 'story.ink');
    const stage = path.join(root, '.narration-stage-existing'), errors = [], events = [];
    fs.mkdirSync(stage); fs.writeFileSync(path.join(stage, 'story-assets.json'), '{}'); fs.writeFileSync(source, 'Before.');
    const { project } = fixture(2, (directory, options) => chokidar.watch(directory, options));
    let changed;
    const reloaded = new Promise(resolve => { changed = resolve; });
    project.mainInk = { projectDir: root, absolutePath: () => source, relativePath: () => 'story.ink', reconcileDisk: async () => changed() };
    project.files = [project.mainInk]; project.refreshUnsavedChanges = () => {}; project.scheduleBrowserPreview = () => {};
    try {
        project.startFileWatching(); project.fileWatcher.on('error', error => errors.push(error));
        project.fileWatcher.on('all', (_event, file) => events.push(file));
        await new Promise(resolve => project.fileWatcher.once('ready', resolve));
        assert(!events.some(file => file.includes('.narration-stage-')));
        const temporary = fs.mkdtempSync(path.join(root, '.narration-stage-'));
        fs.writeFileSync(path.join(temporary, 'story-assets.json'), '{}'); fs.rmSync(temporary, { recursive: true });
        fs.writeFileSync(source, 'After.'); await reloaded;
        assert.deepEqual(errors, []);
        assert(!events.some(file => file.includes('.narration-stage-')));
    } finally { await project.fileWatcher?.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
test('a watch error on one path (EBUSY while a file is copied in) is handled, not thrown in the renderer', () => {
    const { EventEmitter } = require('node:events'), watcher = new EventEmitter(), warnings = [];
    const { project } = fixture(2, () => watcher);
    const warn = console.warn; console.warn = (...args) => warnings.push(args.join(' '));
    try {
        project.mainInk = { projectDir: '/story' }; project.startFileWatching();
        const busy = Object.assign(new Error("EBUSY: resource busy or locked, watch 'C:\\story\\media\\picked.png'"), { code: 'EBUSY' });
        assert.doesNotThrow(() => watcher.emit('error', busy));
        assert.equal(warnings.length, 1); assert.match(warnings[0], /EBUSY/);
    } finally { console.warn = warn; }
});
test('a watch error that arrives after disposal closed the real watcher is handled, not thrown', async () => {
    const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'inky-dispose-watch-')), warnings = [], { project } = fixture();
    const warn = console.warn; console.warn = (...args) => warnings.push(args.join(' '));
    try {
        project.mainInk = { projectDir: root }; project.files = []; project.startFileWatching(); project.dispose();
        const denied = Object.assign(new Error("EPERM: operation not permitted, watch 'C:\\story\\.narration-stage-a'"), { code: 'EPERM' });
        assert.doesNotThrow(() => project.fileWatcher.emit('error', denied));
        assert.equal(warnings.length, 1); assert.match(warnings[0], /EPERM/);
    } finally { console.warn = warn; await project.fileWatcher.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
test('the source watcher waits for in-place saves to finish writing before reporting a change', () => {
    let options;
    const { project } = fixture(2, (_root, value) => { options = value; return { on() { return this; } }; });
    project.mainInk = { projectDir: '/story' }; project.startFileWatching();
    assert(options.awaitWriteFinish, 'A truncate followed by a write must reach the reload as one change');
});
test('a second change while a reload of the same file is pending does not save the cursor again', async () => {
    const handlers = {}, { project, view } = fixture(2, () => ({ on(event, handler) { handlers[event] = handler; return this; } }));
    let finish; const pending = new Promise(resolve => { finish = resolve; });
    const file = { relativePath: () => 'story.ink', absolutePath: () => '/story/story.ink', reconcileDisk: () => pending };
    project.mainInk = file; project.files = [file]; project.activeInkFile = file; project.disposed = true;
    project.mainInk.projectDir = '/story'; project.startFileWatching();
    const first = handlers.change('/story/story.ink'), second = handlers.change('/story/story.ink');
    finish(); await Promise.all([first, second]);
    assert.equal(view.saves, 1);
});
test('project disposal closes its watcher and disposes files once', () => {
    const { project } = fixture(); let closes = 0, listeners = 0, files = 0;
    project.files = [{ dispose: () => files++ }, { dispose: () => files++ }];
    project.fileWatcher = { removeAllListeners() { listeners++; return this; }, close: async () => closes++, on() { return this; } };
    project.dispose(); project.dispose();
    assert.equal(closes, 1); assert.equal(listeners, 1); assert.equal(files, 2);
});
test('closing and replacing a project dispose its resources before notifying other components', () => {
    const { Project, project, sent } = fixture(), order = [];
    project.dispose = () => order.push('dispose');
    project.closeImmediate(); assert.deepEqual(order, ['dispose']); assert.deepEqual(sent, [['project-final-close']]);
    Project.currentProject = project; Project.events = { newProject: value => order.push(value) };
    const next = {}; Project.setProject(next);
    assert.deepEqual(order, ['dispose', 'dispose', next]);
});
test('an external unlink removes the file from the model without deleting a recreated disk file', () => {
    const { project } = fixture(), main = {}, file = {}; let deletes = 0, disposed = 0;
    file.deleteFromDisk = () => deletes++; file.dispose = () => disposed++;
    project.files = [main, file]; project.mainInk = main; project.activeInkFile = main;
    const remove = project.removeInkFile || project.deleteInkFile;
    remove.call(project, file);
    assert.equal(deletes, 0); assert.equal(disposed, 1); assert.deepEqual(project.files, [main]);
});
test('canceling or failing Save before close also cancels a pending update restart', async () => {
    for (const response of [0, 2]) {
        const { project, sent } = fixture(response);
        project.unsavedFiles = [{}];
        project.hasUnsavedChanges = true;
        project.save = callback => callback(false);
        project.closeImmediate = () => assert.fail('unsaved project must stay open');
        project.tryClose();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(sent, [['project-cancelled-close']]);
    }
});
