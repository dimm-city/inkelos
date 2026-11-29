const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function fixture(filename) {
    const source = path.join(__dirname, '../renderer/inkProject.js'), realRequire = createRequire(source);
    const handlers = {}, sent = [], timers = [];
    const context = { exports: {}, console, clearTimeout() {}, setTimeout: callback => { timers.push(callback); }, require(name) {
        if (name === 'electron') return { ipcRenderer: { on: (name, callback) => { handlers[name] = callback; }, send: (...args) => sent.push(args) } };
        if (['./editorView.js', './navView.js', './playerView.js', './inkFile.js', './liveCompiler.js'].includes(name)) return {};
        if (name === './i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    const Project = context.exports.InkProject, project = Object.create(Project.prototype);
    project.mainInk = { absolutePath: () => filename };
    project.hasUnsavedChanges = true; project.ready = true; project.files = [];
    let saves = 0; project.save = () => { saves++; };
    Project.currentProject = project;
    return { project, handlers, sent, timers, saves: () => saves };
}
test('embedded preview never implicitly saves dirty author buffers', () => {
    const f = fixture('/tmp/story.ink');
    f.handlers['browser-preview-start']({}, { root: '/tmp/preview', template: null });
    assert.equal(f.saves(), 0);
    assert.equal(f.timers.length, 1, 'A named story previews its saved disk snapshot');
    assert.equal(f.project.browserPreview.revision, 1);
});
test('untitled preview waits for the author to save without compiling or creating a save dialog', async () => {
    const f = fixture(null);
    f.handlers['browser-preview-start']({}, { root: '/tmp/preview', template: null });
    assert.equal(f.saves(), 0);
    await f.project.buildBrowserPreview(f.project.browserPreview);
    assert(f.sent.some(([name, root, status]) => name === 'browser-preview-status' && root === '/tmp/preview' && status === 'waiting'));
    assert.equal(f.project.browserPreview.running, false);
    assert.equal(f.timers.length, 0);
});
