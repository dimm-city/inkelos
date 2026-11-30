const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
async function fixture(run) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inky-pane-settings-'));
    const file = path.join(__dirname, '../main-process/projectWindow.js'), realRequire = createRequire(file), handlers = new Map();
    const sender = { mainFrame: {} }, context = { exports: {}, module: { exports: {} }, console, process, __dirname: path.dirname(file), require(name) {
        if (name === 'electron') return { app: { getPath: () => root }, ipcMain: { on() {}, handle: (name, callback) => handlers.set(name, callback) } };
        if (name === './inklecate.js') return { Inklecate: {} };
        if (name === './i18n/i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    context.exports = context.module.exports;
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    const ProjectWindow = context.module.exports.ProjectWindow;
    ProjectWindow.withWebContents = contents => contents === sender ? {} : null;
    const prefs = path.join(root, 'view-settings.json');
    fs.writeFileSync(prefs, '{"theme":"dark","custom":"keep"}');
    try { await run({ handler: handlers.get('set-pane-layout'), event: { sender, senderFrame: sender.mainFrame }, prefs }); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
}
test('pane sizes use existing user settings while preserving unrelated preferences', () => fixture(async f => {
    await f.handler(f.event, { sidebar: .25, editor: .6 });
    const prefs = JSON.parse(fs.readFileSync(f.prefs, 'utf8'));
    assert.deepEqual(prefs.paneLayout, { sidebar: .25, editor: .6 });
    assert.equal(prefs.theme, 'dark'); assert.equal(prefs.custom, 'keep');
}));
test('pane settings reject child frames, foreign windows and invalid ratios before writing', () => fixture(async f => {
    const before = fs.readFileSync(f.prefs, 'utf8');
    for (const [event, layout] of [[{ ...f.event, senderFrame: {} }, { editor: .5 }], [{ sender: {}, senderFrame: {} }, { editor: .5 }],
        [f.event, { editor: 0 }], [f.event, { editor: NaN }], [f.event, { editor: 1.5 }], [f.event, { file: '/tmp/other' }]]) {
        await assert.rejects(async () => f.handler(event, layout));
    }
    assert.equal(fs.readFileSync(f.prefs, 'utf8'), before);
}));

test('outer-panel visibility uses the existing pane preferences and validates boolean flags', () => fixture(async f => {
    const layout = { sidebar: .25, editor: .6, sidebarCollapsed: true, previewCollapsed: true };
    await f.handler(f.event, layout);
    assert.deepEqual(JSON.parse(fs.readFileSync(f.prefs, 'utf8')).paneLayout, layout);
    const before = fs.readFileSync(f.prefs, 'utf8');
    for (const value of ['false', 1, null, {}]) await assert.rejects(async () => f.handler(f.event, { sidebarCollapsed: value }));
    assert.equal(fs.readFileSync(f.prefs, 'utf8'), before);
    await f.handler(f.event, { sidebarCollapsed: false, previewCollapsed: false });
    assert.deepEqual(JSON.parse(fs.readFileSync(f.prefs, 'utf8')).paneLayout, { sidebarCollapsed: false, previewCollapsed: false });
}));
