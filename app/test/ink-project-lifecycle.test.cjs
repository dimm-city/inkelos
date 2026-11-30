const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function fixture(response = 2) {
    const filename = path.join(__dirname, '../renderer/inkProject.js'), realRequire = createRequire(filename), sent = [];
    const view = { setFiles() {}, setMainInkFilename() {} };
    const context = { exports: {}, console, clearTimeout, setTimeout, require(name) {
        if (name === 'electron') return { ipcRenderer: { on() {}, send: (...args) => sent.push(args), invoke: async () => ({ response }) } };
        if (name === './editorView.js') return { EditorView: view };
        if (name === './navView.js') return { NavView: view };
        if (['./playerView.js', './inkFile.js', './liveCompiler.js'].includes(name)) return {};
        if (name === './i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const Project = context.exports.InkProject, project = Object.create(Project.prototype);
    return { Project, project, sent };
}
test('project disposal closes its watcher and disposes files once', () => {
    const { project } = fixture(); let closes = 0, listeners = 0, files = 0;
    project.files = [{ dispose: () => files++ }, { dispose: () => files++ }];
    project.fileWatcher = { removeAllListeners: () => listeners++, close: () => closes++ };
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
