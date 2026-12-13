const { it: test, afterEach } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const Settings = require('../projectSettings.js');

const roots = [];
afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inky-window-test-'));
    roots.push(root);
    const file = path.join(__dirname, '../main-process/projectWindow.js');
    const realRequire = createRequire(file), errors = [], messages = [], handlers = new Map();
    const electron = {
        app: { getPath: () => root },
        ipcMain: { on: (name, fn) => handlers.set(name, fn), handle() {} },
        dialog: { showErrorBox: (...args) => errors.push(args), showMessageBox: async (...args) => { messages.push(args); return { response: 0 }; } }
    };
    const load = (source, require) => {
        const context = { module: { exports: {} }, __dirname: path.dirname(file), console, process, setTimeout, clearTimeout, require };
        context.exports = context.module.exports;
        vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
        return context.module.exports;
    };
    const context = {
        module: { exports: {} }, __dirname: path.dirname(file), console, process,
        require(name) {
            if (name === 'electron') return electron;
            if (name === './settingsReadError.js') return load(path.join(path.dirname(file), 'settingsReadError.js'), context.require);
            if (name === './i18n/i18n.js') return { _: text => text };
            if (name === './inklecate.js') return { Inklecate: {} };
            return realRequire(name);
        }
    };
    context.exports = context.module.exports;
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    const win = Object.create(context.module.exports.ProjectWindow.prototype);
    win.mainInkAbsPath = path.join(root, 'story.ink');
    win.webExport = {};
    win.settings = {};
    win.browserWindow = { webContents: { send() {} }, isDestroyed: () => false };
    const template = path.join(root, 'template');
    fs.mkdirSync(template);
    fs.writeFileSync(path.join(template, 'index.html'), '<html></html>');
    context.module.exports.ProjectWindow.withWebContents = () => win;
    return { root, win, errors, messages, template, handlers, settings: Settings.filename(win.mainInkAbsPath) };
}

test('a session-only template survives saving the story and can be persisted after recovery', async function() {
    const { win, errors, messages, template, settings } = fixture();
    fs.writeFileSync(settings, '{"webExport":{"template":null},"customInkSnippets":[]}');
    fs.chmodSync(settings, 0o444);
    try { fs.accessSync(settings, fs.constants.W_OK); this.skip(); }
    catch (error) { if (!['EACCES', 'EPERM'].includes(error.code)) throw error; }
    try {
        await win.selectWebTemplate(template);
        assert.equal(messages.length, 1); assert.deepEqual(errors, []);
        assert.equal(Settings.read(win.mainInkAbsPath).webExport.template, null);
        win.refreshProjectSettings(win.mainInkAbsPath);
        assert.equal(win.webExport.template, template);
        assert.equal(messages.length, 1, 'Saving the story should not repeat the preference warning');
    } finally { fs.chmodSync(settings, 0o644); }
    await win.selectWebTemplate(template);
    assert.equal(Settings.webExport(Settings.read(win.mainInkAbsPath), win.mainInkAbsPath).template, template);
    Settings.writeWebExport(win.mainInkAbsPath, { template: null });
    win.refreshProjectSettings(win.mainInkAbsPath);
    assert.equal(win.webExport.template, null, 'Successful persistence must clear the session override');
});

test('a settings file read while it is half written is read again, with no blocking error box', async function() {
    const { win, errors, messages, settings } = fixture();
    fs.writeFileSync(settings, '{"webExport":{"template":nu');
    win.refreshProjectSettings(win.mainInkAbsPath);
    assert.deepEqual(errors, [], 'a blocking error box would freeze the main process');
    fs.writeFileSync(settings, '{"webExport":{"template":null},"customInkSnippets":["done"]}');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.deepEqual(win.settings.customInkSnippets, ['done']);
    assert.deepEqual(errors, []); assert.deepEqual(messages, []);
});

test('a settings file that stays unreadable is reported once, without blocking', async function() {
    const { win, errors, messages, settings } = fixture();
    fs.writeFileSync(settings, '{"webExport":');
    win.refreshProjectSettings(win.mainInkAbsPath);
    await new Promise(resolve => setTimeout(resolve, 1200));
    assert.deepEqual(errors, []);
    assert.equal(messages.length, 1);
    assert.match(messages[0][1].detail, /Unexpected end of JSON input/);
});

test('selection keeps the library path when a template folder is a symlink', async function() {
    const { root, win, template } = fixture();
    const alias = path.join(root, 'Library name');
    try { fs.symlinkSync(template, alias, 'junction'); }
    catch (error) { if (error.code === 'EPERM') this.skip(); throw error; }
    await win.selectWebTemplate(alias);
    assert.equal(win.webExport.template, alias);
    assert.equal(Settings.webExport(Settings.read(win.mainInkAbsPath), win.mainInkAbsPath).template, alias);
});

test('choosing an invalid template leaves the selected template and settings untouched', async function() {
    const { root, win, template, settings } = fixture();
    await win.selectWebTemplate(template);
    const original = fs.readFileSync(settings, 'utf8');
    const invalid = path.join(root, 'empty'); fs.mkdirSync(invalid);
    await assert.rejects(win.selectWebTemplate(invalid), /template folder containing index.html/);
    assert.equal(win.webExport.template, template);
    assert.equal(fs.readFileSync(settings, 'utf8'), original);
});

test('web controls receive active template, export directory and preview state as plain data', () => {
    const { win } = fixture(), messages = [];
    win.browserWindow.webContents.send = (...args) => messages.push(args);
    win.webExport = { template: path.join('templates', 'A <template>'), directory: '/exports/game' };
    win.browserPreview = {};
    win.refreshWebState();
    assert.deepEqual(structuredClone(messages), [['web-state', { templateName: 'A <template>', directory: '/exports/game', includeMedia: true, generateNarration: false, zip: false, previewEnabled: true,
        previewMode: 'debug', previewUrl: null, previewStatus: 'waiting', previewError: null, templateRestarted: false }]]);
    win.browserWindow.isDestroyed = () => true;
    win.refreshWebState();
    assert.equal(messages.length, 1);
});

test('web controls follow template selection and restored project preferences', async () => {
    const { win, template, settings } = fixture(), messages = [];
    win.browserWindow.webContents.send = (...args) => messages.push(args);
    await win.selectWebTemplate(template);
    assert.equal(messages.filter(message => message[0] === 'web-state').at(-1)?.[1].templateName, 'template');
    fs.writeFileSync(settings, JSON.stringify({ webExport: { template: null, directory: 'web' } }));
    win.refreshProjectSettings(win.mainInkAbsPath);
    assert.deepEqual(structuredClone(messages.filter(message => message[0] === 'web-state').at(-1)?.[1]), {
        templateName: 'Classic (built-in)', directory: path.join(path.dirname(settings), 'web'), includeMedia: true, generateNarration: false, zip: false, previewEnabled: false,
        previewMode: 'debug', previewUrl: null, previewStatus: 'off', previewError: null, templateRestarted: false
    });
});

test('an unsaved story still updates web controls when selecting a template', async () => {
    const { win, template } = fixture(), messages = [];
    win.mainInkAbsPath = null;
    win.browserWindow.webContents.send = (...args) => messages.push(args);
    await win.selectWebTemplate(template);
    assert.equal(messages.filter(message => message[0] === 'web-state').at(-1)?.[1].templateName, 'template');
});
test('closing a crashed renderer uses final cleanup instead of sending an unanswered close request', async () => {
    const { win } = fixture(), sent = []; let closes = 0;
    win.browserWindow.webContents.isCrashed = () => true;
    win.browserWindow.webContents.send = (...args) => sent.push(args);
    win.finalClose = async () => { closes++; };
    await win.tryClose();
    assert.equal(closes, 1); assert.deepEqual(sent, []);
});
test('closing a healthy renderer still asks the project about unsaved work', async () => {
    const { win } = fixture(), sent = []; let closes = 0;
    win.browserWindow.webContents.isCrashed = () => false;
    win.browserWindow.webContents.send = (...args) => sent.push(args);
    win.finalClose = async () => { closes++; };
    await win.tryClose();
    assert.equal(closes, 0); assert.deepEqual(sent, [['project-tryClose']]);
});


test('Save As retains export inclusion settings while resetting the old destination', () => {
    const { root, win, handlers } = fixture();
    win.webExport = { template: null, includeTemplate: false, include: [], generateNarration: true, zip: true, directory: '/old', script: 'old.js' };
    const target = path.join(root, 'renamed.ink');
    handlers.get('main-file-saved')({ sender: {} }, target);
    assert.equal(win.webExport.includeTemplate, false);
    assert.deepEqual(Array.from(win.webExport.include), []); assert.equal(win.webExport.directory, null);
    const saved = Settings.webExport(Settings.read(target), target);
    assert.equal(saved.includeTemplate, false); assert.deepEqual(saved.include, []);
    assert.equal(saved.generateNarration, true); assert.equal(saved.zip, true);
});

test('export options persist per project and invalid or failed writes use existing settings handling', () => {
    const { win, settings, errors, messages } = fixture();
    for (const enabled of [true, false]) {
        for (const key of ['generateNarration', 'zip']) win.setExportOption({ key, value: enabled });
        win.refreshProjectSettings(win.mainInkAbsPath);
        assert.equal(win.webExport.generateNarration, enabled); assert.equal(win.webExport.zip, enabled);
    }
    const original = fs.readFileSync(settings, 'utf8');
    for (const value of [{ key: 'zip', value: 'false' }, { key: 'unknown', value: true }]) assert.throws(() => win.setExportOption(value), /valid export/);
    assert.equal(fs.readFileSync(settings, 'utf8'), original);
    fs.chmodSync(settings, 0o444); win.setExportOption({ key: 'zip', value: true });
    assert.deepEqual(errors, []); assert.equal(messages.length, 1); assert.match(messages[0][1].detail, /session/);
    assert.equal(win.webExport.zip, true); assert.equal(fs.readFileSync(settings, 'utf8'), original);
});

test('the media toggle changes only the media glob and persists both choices for this project', () => {
    const { win, settings, template } = fixture();
    const existing = { custom: 42, narration: { onSave: 'manual' }, webExport: { template, directory: '/published', script: 'game.js', includeTemplate: false, include: ['media/**', 'audio/**', 'story-assets.json'], custom: 'keep' } };
    fs.writeFileSync(settings, JSON.stringify(existing));
    win.webExport = Settings.webExport(existing, win.mainInkAbsPath);
    win.setIncludeMedia(false);
    let saved = Settings.read(win.mainInkAbsPath);
    assert.deepEqual(saved.webExport.include, ['audio/**', 'story-assets.json']);
    assert.equal(saved.webExport.includeTemplate, false); assert.equal(saved.webExport.script, 'game.js');
    assert.equal(saved.webExport.custom, 'keep'); assert.equal(saved.custom, 42); assert.deepEqual(saved.narration, { onSave: 'manual' });
    win.refreshProjectSettings(win.mainInkAbsPath); assert.equal(win.webExport.include.includes('media/**'), false);
    win.setIncludeMedia(true); win.setIncludeMedia(true);
    saved = Settings.read(win.mainInkAbsPath);
    assert.deepEqual(saved.webExport.include, ['audio/**', 'story-assets.json', 'media/**']);
    assert.throws(() => win.setIncludeMedia('false'), /boolean/);
});
test('new and untitled stories default to including media and retain the toggle when first saved', () => {
    const { win, handlers, root } = fixture();
    const sent = []; win.browserWindow.webContents.send = (...args) => sent.push(args);
    win.refreshWebState(); assert.equal(sent.at(-1)[1].includeMedia, true);
    win.mainInkAbsPath = null; win.setIncludeMedia(false); assert.equal(sent.at(-1)[1].includeMedia, false);
    const main = path.join(root, 'first-save.ink'); handlers.get('main-file-saved')({ sender: {} }, main);
    assert.deepEqual(Settings.webExport(Settings.read(main), main).include, []);
});
test('failed media setting writes use the existing session-only error handling', () => {
    const { win, settings, errors, messages } = fixture();
    fs.writeFileSync(settings, '{}'); fs.chmodSync(settings, 0o444);
    win.setIncludeMedia(false);
    assert.deepEqual(errors, []); assert.equal(messages.length, 1); assert.match(messages[0][1].detail, /session/);
    assert.equal(fs.readFileSync(settings, 'utf8'), '{}');
    assert.deepEqual(Array.from(win.webExport.include), []);
});
