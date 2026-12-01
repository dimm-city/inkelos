const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const path = require('node:path');
function fixture(installTemplates = async () => {}) {
    const { createWebActions } = require('../main-process/webActions.js');
    const messages = [], errors = [], exports = [];
    const contents = { mainFrame: {} };
    const win = { browserWindow: { webContents: { send: (...args) => messages.push(args) } },
        webExport: { template: '/library/My template' },
        selectPreviewMode: async mode => { exports.push(['mode', mode]); },
        openBrowserPreview: async () => { exports.push('browser'); },
        exportForWeb: () => exports.push('export') };
    let refreshes = 0;
    const windows = { focused: () => win, withWebContents: sender => sender === contents ? win : null,
        templatesDirectory: () => '/library' };
    const actions = createWebActions({ windows, app: { getPath: key => '/' + key },
        dialog: { showErrorBox: (...args) => errors.push(args) }, refreshMenus: () => refreshes++,
        exists: value => value === '/downloads', translate: value => value, installTemplates });
    return { actions, win, windows, contents, messages, errors, exports,
        refreshes: () => refreshes, event: { sender: contents, senderFrame: contents.mainFrame } };
}
test('native template action preserves the library, selection and downloads chooser defaults', async () => {
    const f = fixture(); await f.actions.chooseWebTemplate();
    assert.deepEqual(f.messages, [['choose-web-template', { library: '/library', selected: '/library/My template', sourceDirectory: '/downloads' }]]);
});
test('the chooser waits for one shared bundled installation across project windows', async () => {
    let finish, installs = 0;
    const f = fixture(library => { assert.equal(library, '/library'); installs++; return new Promise(resolve => { finish = resolve; }); });
    const first = f.actions.chooseWebTemplate(), second = f.actions.chooseWebTemplate();
    assert.deepEqual(f.messages, []);
    finish(); await Promise.all([first, second]);
    assert.equal(installs, 1); assert.equal(f.messages.length, 2);
    await f.actions.chooseWebTemplate();
    assert.equal(installs, 1);
});
test('a bundled installation failure keeps the chooser usable and can retry', async () => {
    let installs = 0;
    const f = fixture(async () => { if (++installs === 1) throw new Error('Library is read only'); });
    await f.actions.chooseWebTemplate();
    assert.match(f.errors[0][0], /bundled.*templates/i);
    assert.equal(f.messages.length, 1, 'Classic and external templates must remain available');
    await f.actions.chooseWebTemplate();
    assert.equal(installs, 2); assert.equal(f.messages.length, 2);
});
test('a project closed during template installation does not receive a chooser request', async () => {
    let finish;
    const f = fixture(() => new Promise(resolve => { finish = resolve; }));
    const choosing = f.actions.chooseWebTemplate();
    f.win.browserWindow.isDestroyed = () => true;
    finish(); await choosing;
    assert.deepEqual(f.messages, []);
});
test('renderer actions target their own project window even when another window is focused', async () => {
    const f = fixture(); f.windows.focused = () => { throw new Error('must not use focus'); };
    await f.actions.fromRenderer(f.event, 'exportForWeb');
    assert.deepEqual(f.exports, ['export']);
});
test('only named actions from the registered main frame are accepted', async () => {
    const f = fixture();
    for (const [event, action] of [[{ sender: {} }, 'exportForWeb'], [{ ...f.event, senderFrame: {} }, 'exportForWeb'],
        [f.event, 'constructor'], [f.event, 'showOpenDialog']]) {
        await assert.rejects(f.actions.fromRenderer(event, action));
    }
    assert.deepEqual(f.exports, []); assert.deepEqual(f.messages, []);
});
test('preview action reuses the project operation and refreshes menu state', async () => {
    const f = fixture(); await f.actions.fromRenderer(f.event, 'openBrowserPreview');
    assert.deepEqual(f.exports, ['browser']); assert.equal(f.refreshes(), 1);
});
test('preview failures retain the existing error dialog and refresh menu state', async () => {
    const f = fixture(); f.win.openBrowserPreview = async () => { throw new Error('port unavailable'); };
    await f.actions.openBrowserPreview();
    assert.deepEqual(f.errors, [['Browser preview failed', 'port unavailable']]);
    assert.equal(f.refreshes(), 1);
});
test('native actions without an open project do nothing', async () => {
    const f = fixture(); f.windows.focused = () => null;
    f.actions.chooseWebTemplate(); f.actions.exportForWeb(); await f.actions.openBrowserPreview();
    assert.deepEqual(f.messages, []); assert.deepEqual(f.exports, []); assert.equal(f.refreshes(), 0);
});
test('embedded mode and explicit browser actions use the requesting project and validate mode', async () => {
    const f = fixture(); f.windows.focused = () => { throw new Error('must not use focus'); };
    await f.actions.fromRenderer(f.event, 'selectPreviewMode', 'web');
    await f.actions.fromRenderer(f.event, 'selectPreviewMode', 'debug');
    await f.actions.fromRenderer(f.event, 'openBrowserPreview');
    assert.deepEqual(f.exports, [['mode', 'web'], ['mode', 'debug'], 'browser']);
    assert.equal(f.refreshes(), 3);
    await assert.rejects(f.actions.fromRenderer(f.event, 'selectPreviewMode', 'file:///private'), /mode/i);
    assert.equal(f.exports.length, 3);
});
test('embedded preview failures report the existing error and preserve controls', async () => {
    const f = fixture(); f.win.selectPreviewMode = async () => { throw new Error('build failed'); };
    await f.actions.fromRenderer(f.event, 'selectPreviewMode', 'web');
    assert.deepEqual(f.errors, [['Browser preview failed', 'build failed']]);
    assert.equal(f.refreshes(), 1);
});
test('obsolete preview toggle is not an exposed action', async () => {
    const f = fixture();
    await assert.rejects(f.actions.fromRenderer(f.event, 'toggleBrowserPreview'), /Unknown web action/);
    assert.equal(f.actions.toggleBrowserPreview, undefined);
});

test('the media toggle uses the owning project and rejects subframes and other windows', async () => {
    const f = fixture(), changes = [];
    f.win.setIncludeMedia = value => changes.push(value);
    await f.actions.fromRenderer(f.event, 'setIncludeMedia', false);
    await f.actions.fromRenderer(f.event, 'setIncludeMedia', true);
    await assert.rejects(f.actions.fromRenderer({ ...f.event, senderFrame: {} }, 'setIncludeMedia', false), /main frame|project window/);
    await assert.rejects(f.actions.fromRenderer({ sender: {}, senderFrame: {} }, 'setIncludeMedia', false), /project window/);
    assert.deepEqual(changes, [false, true]);
});

test('export options use only the requesting project main frame', async () => {
    const f = fixture(), changes = [];
    f.win.setExportOption = value => changes.push(value);
    const choice = { key: 'zip', value: true };
    await f.actions.fromRenderer(f.event, 'setExportOption', choice);
    await assert.rejects(f.actions.fromRenderer({ ...f.event, senderFrame: {} }, 'setExportOption', choice), /project window/);
    assert.deepEqual(changes, [choice]);
});
