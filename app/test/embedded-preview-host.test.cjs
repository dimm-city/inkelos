const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function fixture() {
    const filename = path.join(__dirname, '../main-process/projectWindow.js');
    const realRequire = createRequire(filename), sent = [], opened = [], handlers = {}, errors = [];
    let starts = 0, openFailure = null;
    class Preview {
        constructor() { starts++; this.root = '/tmp/test-preview'; this.url = 'http://127.0.0.1:1234/session/'; this.ready = Promise.resolve(); }
        async publish(revision, content, template) { this.build = { revision, content, template }; return true; }
        fail(error) { this.error = error; }
    }
    const context = { exports: {}, module: { exports: {} }, console, process, __dirname: path.dirname(filename), require(name) {
        if (name === 'electron') return { app: { getPath: () => '/tmp' }, shell: { openExternal: async url => { opened.push(url); if (openFailure) throw openFailure; } },
            ipcMain: { on: (name, callback) => { handlers[name] = callback; }, handle: (name, callback) => { handlers[name] = callback; } }, dialog: { showErrorBox: (...args) => errors.push(args) } };
        if (name === './browserPreview.js') return { BrowserPreview: Preview };
        if (name === './inklecate.js') return { Inklecate: {} };
        if (name === './i18n/i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    context.exports = context.module.exports;
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const ProjectWindow = context.module.exports.ProjectWindow;
    const win = Object.create(ProjectWindow.prototype), sender = { mainFrame: {} };
    win.settings = {}; win.webExport = {}; win.previewMode = 'debug'; win.browserPreview = null;
    win.browserWindow = { webContents: { send: (...args) => sent.push(args) } };
    ProjectWindow.withWebContents = value => value === sender ? win : null;
    return { win, sent, opened, handlers, errors, event: { sender, senderFrame: sender.mainFrame }, starts: () => starts, failOpen: error => { openFailure = error; } };
}
test('Web mode lazily starts the shared preview without opening an external browser', async () => {
    const f = fixture(); assert.equal(f.starts(), 0);
    await f.win.selectPreviewMode('web');
    assert.equal(f.starts(), 1); assert.equal(f.win.previewMode, 'web'); assert.deepEqual(f.opened, []);
    assert(f.sent.some(([name]) => name === 'browser-preview-start'));
    await f.handlers['browser-preview-publish'](f.event, f.win.browserPreview.root, 1, {}, null);
    assert.deepEqual(f.opened, []);
    assert.equal(f.sent.filter(([name]) => name === 'web-state').at(-1)[1].previewUrl, f.win.browserPreview.url);
    await f.win.selectPreviewMode('debug'); await f.win.selectPreviewMode('web');
    assert.equal(f.starts(), 1, 'Switching views retains the same runtime/server');
    await f.win.openBrowserPreview(); assert.deepEqual(f.opened, [f.win.browserPreview.url]);
});
test('Open in browser waits for a successful first build and errors retain last-good URL', async () => {
    const f = fixture(); await f.win.openBrowserPreview(); assert.deepEqual(f.opened, []);
    const preview = f.win.browserPreview;
    await f.handlers['browser-preview-publish'](f.event, preview.root, 1, {}, null);
    assert.deepEqual(f.opened, [preview.url]);
    f.handlers['browser-preview-error'](f.event, preview.root, 'Missing target');
    const state = f.sent.filter(([name]) => name === 'web-state').at(-1)[1];
    assert.equal(state.previewStatus, 'error'); assert.equal(state.previewUrl, preview.url);
    assert.equal(state.previewError, 'Missing target');
});
test('preview IPC rejects subframe requests and unknown modes', async () => {
    const f = fixture(); await f.win.selectPreviewMode('web');
    await assert.rejects(f.win.selectPreviewMode('unknown'), /mode/);
    await assert.rejects(f.handlers['browser-preview-publish']({ ...f.event, senderFrame: {} }, f.win.browserPreview.root, 1, {}, null), /main frame/);
    assert.equal(f.win.browserPreview.build, undefined);
});

test('failure to open an external browser does not reject or discard a successful preview publication', async () => {
    const f = fixture(); f.failOpen(new Error('No browser available'));
    await f.win.openBrowserPreview();
    const preview = f.win.browserPreview;
    await assert.doesNotReject(f.handlers['browser-preview-publish'](f.event, preview.root, 1, {}, null));
    assert.equal(preview.build.revision, 1);
    assert.equal(preview.openRequested, false);
    assert.equal(f.errors.length, 1);
    assert.match(f.errors[0][1], /No browser available/);
});
test('late first publication cannot open a browser after its preview is stopped', async () => {
    const f = fixture(); await f.win.openBrowserPreview();
    const preview = f.win.browserPreview; let finishPublish;
    const pending = new Promise(resolve => { finishPublish = resolve; });
    preview.publish = async () => { await pending; preview.build = { revision: 1 }; return true; };
    const published = f.handlers['browser-preview-publish'](f.event, preview.root, 1, {}, null);
    // stopBrowserPreview detaches the preview before awaiting renderer idle.
    f.win.browserPreview = null;
    finishPublish(); await published;
    assert.deepEqual(f.opened, []);
});
test('queued preview notifications from closed windows or child frames are ignored without throwing', async () => {
    const f = fixture(); await f.win.selectPreviewMode('web');
    const preview = f.win.browserPreview;
    for (const event of [{ sender: {}, senderFrame: {} }, { ...f.event, senderFrame: {} }, { sender: f.event.sender }]) {
        assert.doesNotThrow(() => f.handlers['browser-preview-error'](event, preview.root, 'stale'));
        assert.doesNotThrow(() => f.handlers['browser-preview-status'](event, preview.root, 'building'));
        assert.doesNotThrow(() => f.handlers['browser-preview-stopped'](event, preview.root));
        assert.doesNotThrow(() => f.handlers['browser-preview-cancel'](event));
    }
    assert.equal(preview.error, undefined); assert.equal(preview.status, undefined);
    await assert.rejects(f.handlers['browser-preview-publish']({ sender: {}, senderFrame: {} }, preview.root, 1, {}, null), /main frame/);
});
