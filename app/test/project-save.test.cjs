const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function fixture() {
    const filename = path.join(__dirname, '../renderer/inkProject.js'), realRequire = createRequire(filename), states = [], sent = [];
    const view = { setFiles() {}, setMainInkFilename() {}, showInkFile() {} };
    const context = { exports: {}, console, clearTimeout, setTimeout, require(name) {
        if (name === 'electron') return { ipcRenderer: { on() {}, send: (...args) => sent.push(args) } };
        if (name === './editorView.js') return { EditorView: view };
        if (name === './navView.js') return { NavView: view };
        if (['./playerView.js', './inkFile.js', './liveCompiler.js'].includes(name)) return {};
        if (name === './i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const Project = context.exports.InkProject, project = Object.create(Project.prototype);
    Project.events = { didSave() {}, persistenceState: state => states.push(state) };
    project.files = []; project.unsavedFiles = [];
    project.scheduleBrowserPreview = () => {}; project.startFileWatching = () => {}; project.mainInk = null;
    function file(name, save) {
        const item = { hasUnsavedChanges: true, saveState: 'dirty', projectDir: '/story', filename: () => name, relativePath: () => name, absolutePath: () => '/story/' + name, save };
        project.files.push(item); project.unsavedFiles.push(item); project.mainInk ||= item; project.activeInkFile ||= item; return item;
    }
    return { project, file, states, sent };
}
test('a repeated project Save queues the current buffers and completes every caller', async () => {
    const f = fixture(), pending = []; let writes = 0;
    const file = f.file('story.ink', callback => { writes++; return new Promise(resolve => pending.push(() => { file.hasUnsavedChanges = false; callback?.(true); resolve(true); })); });
    const a = f.project.save(), b = f.project.save();
    assert(b && typeof b.then === 'function', 'second Save must have a completion');
    await Promise.resolve(); pending.shift()(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes, 2); pending.shift()();
    assert.equal(await a, true); assert.equal(await b, true); assert.equal(f.project.saveActive, false);
});
test('a synchronous file failure releases project saving and identifies the failing include', async () => {
    const f = fixture(); f.file('story.ink', async () => true);
    f.file('chapter.ink', () => { throw new Error('directory denied'); });
    assert.equal(await f.project.save(), false); assert.equal(f.project.saveActive, false);
    assert.equal(f.project.hasUnsavedChanges, true);
    assert.match(f.states.at(-1).message, /chapter.ink.*directory denied/);
});
test('canceling the first source save completes once, stays dirty and never announces a path', async () => {
    const f = fixture(); const main = f.file('Untitled.ink', async () => false); main.projectDir = null;
    let completions = 0;
    assert.equal(await f.project.save(() => completions++), false);
    assert.equal(completions, 1); assert.equal(f.project.saveActive, false);
    assert.equal(f.sent.some(([name]) => name === 'main-file-saved'), false);
});
test('reloading an inactive conflicted include notifies compilation and resumes preview when all conflicts clear', async () => {
    const f = fixture(); const main = f.file('story.ink', async () => true); main.hasUnsavedChanges = false;
    let fileChanges = 0, previews = 0;
    const include = f.file('chapter.ink', async () => true);
    include.externalConflict = { content: 'Disk chapter', deleted: false }; include.saveState = 'conflict';
    include.reconcileDisk = async () => {}; include.document = { setValue() {} }; include.symbols = { parse() {} };
    include.events = { fileChanged: () => fileChanges++ };
    f.project.browserPreview = { conflict: true }; f.project.scheduleBrowserPreview = () => previews++;
    await f.project.resolveConflict('reload');
    assert.equal(include.hasUnsavedChanges, false); assert.equal(fileChanges, 1);
    assert.equal(f.project.browserPreview.conflict, false); assert.equal(previews, 1);
});
