const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const path = require('node:path');
function fixture() {
    const { createWebActions } = require('../main-process/webActions.js');
    const messages = [], errors = [], exports = [];
    const contents = { mainFrame: {} };
    const win = { browserWindow: { webContents: { send: (...args) => messages.push(args) } },
        webExport: { template: '/library/My template' },
        toggleBrowserPreview: async () => { exports.push('preview'); },
        exportForWeb: () => exports.push('export') };
    let refreshes = 0;
    const windows = { focused: () => win, withWebContents: sender => sender === contents ? win : null,
        templatesDirectory: () => '/library' };
    const actions = createWebActions({ windows, app: { getPath: key => '/' + key },
        dialog: { showErrorBox: (...args) => errors.push(args) }, refreshMenus: () => refreshes++,
        exists: value => value === '/downloads', translate: value => value });
    return { actions, win, windows, contents, messages, errors, exports,
        refreshes: () => refreshes, event: { sender: contents, senderFrame: contents.mainFrame } };
}
test('native template action preserves the library, selection and downloads chooser defaults', () => {
    const f = fixture(); f.actions.chooseWebTemplate();
    assert.deepEqual(f.messages, [['choose-web-template', { library: '/library', selected: '/library/My template', sourceDirectory: '/downloads' }]]);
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
    const f = fixture(); await f.actions.fromRenderer(f.event, 'toggleBrowserPreview');
    assert.deepEqual(f.exports, ['preview']); assert.equal(f.refreshes(), 1);
});
test('preview failures retain the existing error dialog and refresh menu state', async () => {
    const f = fixture(); f.win.toggleBrowserPreview = async () => { throw new Error('port unavailable'); };
    await f.actions.toggleBrowserPreview();
    assert.deepEqual(f.errors, [['Browser preview failed', 'port unavailable']]);
    assert.equal(f.refreshes(), 1);
});
test('native actions without an open project do nothing', async () => {
    const f = fixture(); f.windows.focused = () => null;
    f.actions.chooseWebTemplate(); f.actions.exportForWeb(); await f.actions.toggleBrowserPreview();
    assert.deepEqual(f.messages, []); assert.deepEqual(f.exports, []); assert.equal(f.refreshes(), 0);
});
