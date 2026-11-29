const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { InkMode } = require('../renderer/inkLanguage.js');

test('closing an Ink file cancels symbol work and document notifications exactly once', async () => {
    const { InkFile } = require('../renderer/inkFile.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inky-file-dispose-'));
    const filename = path.join(root, 'story.ink'); fs.writeFileSync(filename, 'Text.\n-> END\n');
    let file, changes = 0;
    try {
        await new Promise((resolve, reject) => {
            file = new InkFile(filename, null, false, new InkMode(), {
                fileChanged: () => changes++, includesChanged() {}, loadError: reject, diskLoaded: resolve
            });
        });
        file.document.dispatch({ changes: { from: 0, insert: 'New ' } });
        assert(file.symbols.parseTimeout);
        file.dispose(); file.dispose();
        assert.equal(file.symbols.parseTimeout, null);
        const before = changes;
        file.document.dispatch({ changes: { from: 0, insert: 'Late ' } });
        assert.equal(changes, before);
    } finally {
        if (file?.symbols.parseTimeout) clearTimeout(file.symbols.parseTimeout);
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('a disposed file cannot finish a delayed disk load or publish stale project events', () => {
    const filename = path.join(__dirname, '../renderer/inkFile.js'), realRequire = createRequire(filename);
    let statCallback, reads = 0, events = 0;
    const context = { exports: {}, console, require(name) {
        if (name === 'fs') return { stat: (file, callback) => { statCallback = callback; }, readFile: () => reads++ };
        if (name === 'electron') return { ipcRenderer: {} };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const file = new context.exports.InkFile('/project/story.ink', null, false, new InkMode(), {
        fileChanged: () => events++, includesChanged: () => events++, loadError: () => events++, diskLoaded: () => events++
    });
    file.dispose(); statCallback(null, { isFile: () => true });
    assert.equal(reads, 0); assert.equal(events, 0);
});

test('loading a directory reports a file error instead of dereferencing a null filesystem error', () => {
    const filename = path.join(__dirname, '../renderer/inkFile.js'), realRequire = createRequire(filename);
    let statCallback; const errors = [];
    const context = { exports: {}, console, require(name) {
        if (name === 'fs') return { stat: (file, callback) => { statCallback = callback; } };
        if (name === 'electron') return { ipcRenderer: {} };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const file = new context.exports.InkFile('/project/folder.ink', null, false, new InkMode(), {
        fileChanged() {}, includesChanged() {}, loadError: error => errors.push(error)
    });
    try {
        assert.doesNotThrow(() => statCallback(null, { isFile: () => false }));
        assert.match(errors[0], /ink file not found/);
    } finally { file.dispose(); }
});
