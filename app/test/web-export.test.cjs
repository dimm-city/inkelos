const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function rendererExporter(root, filename = 'chapter.ink', title = 'A title $& <café>', overrides = {}) {
    const source = path.join(__dirname, '../renderer/inkProject.js'), realRequire = createRequire(source);
    const contents = { mainFrame: {} }, handlers = new Map();
    require('../main-process/webExporter.js').registerWebExportHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
        windows: { withWebContents: sender => sender === contents ? {} : null },
        compiler: { getExportArtifact: id => { assert.equal(id, 'completed'); return path.join(root, 'compiled.json'); } }
    });
    const ipc = { on() {}, invoke: (name, request) => handlers.get(name)({ sender: contents, senderFrame: contents.mainFrame }, request), ...overrides.ipc };
    const context = { exports: {}, __dirname: path.dirname(source), console, setTimeout, clearTimeout, require(name) {
        if (name === 'electron') return { ipcRenderer: ipc };
        if (name === './i18n.js') return { _: value => value };
        if (name === './liveCompiler.js') return { LiveCompiler: overrides.compiler || {} };
        if (['./editorView.js', './navView.js', './playerView.js', './inkFile.js'].includes(name)) return {};
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    const project = Object.create(context.exports.InkProject.prototype);
    project.mainInk = { filename: () => filename, symbols: { globalDictionaryStyleTags: title ? { title } : null } };
    return {
        project,
        build: (target, template, metadata) => project.buildForWeb('completed', target, template, metadata),
        update: target => project.convertJSONToJS('completed', target)
    };
}
async function fixture(run) {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'inky-export-test-'));
    try {
        await fs.promises.writeFile(path.join(root, 'compiled.json'), '{"inkVersion":21,"root":["^Café"]}\n');
        const template = path.join(root, 'template');
        await fs.promises.mkdir(path.join(template, 'assets'), { recursive: true });
        await fs.promises.writeFile(path.join(template, 'index.html'), '<title>##STORY TITLE##</title><script src="##JAVASCRIPT FILENAME##"></script>');
        await fs.promises.writeFile(path.join(template, 'assets', 'player.js'), '/* unchanged template asset */');
        await run({ root, template, exporter: rendererExporter(root) });
    } finally { await fs.promises.rm(root, { recursive: true, force: true }); }
}
test('web export preserves classic filename, title replacement, runtime and exact story wrapper', () => fixture(async ({ root, exporter }) => {
    const target = path.join(root, 'web');
    assert.equal(await exporter.build(target), 'chapter.js');
    const html = await fs.promises.readFile(path.join(target, 'index.html'), 'utf8');
    assert(html.includes('A title $& <café>')); assert(html.includes('chapter.js'));
    assert.equal(await fs.promises.readFile(path.join(target, 'chapter.js'), 'utf8'), 'var storyContent = {"inkVersion":21,"root":["^Café"]}\n;');
    assert.deepEqual(await fs.promises.readFile(path.join(target, 'ink.js')), await fs.promises.readFile(require.resolve('inkjs')));
}));
test('classic main.ink avoids main.js collision and preview metadata overrides filename and title', () => fixture(async ({ root }) => {
    const exporter = rendererExporter(root, 'main.ink', null);
    assert.equal(await exporter.build(path.join(root, 'classic')), 'story.js');
    const target = path.join(root, 'preview');
    assert.equal(await exporter.build(target, null, { script: 'preview.js', title: 'Saved title' }), 'preview.js');
    assert((await fs.promises.readFile(path.join(target, 'index.html'), 'utf8')).includes('Saved title'));
}));
test('custom web export uses story.js and copies assets without replacing unrelated files', () => fixture(async ({ root, template, exporter }) => {
    const target = path.join(root, 'custom'); await fs.promises.mkdir(target);
    await fs.promises.writeFile(path.join(target, 'keep.txt'), 'keep');
    assert.equal(await exporter.build(target, template, { script: 'ignored.js', title: 'Custom $&' }), 'story.js');
    assert.equal(await fs.promises.readFile(path.join(target, 'index.html'), 'utf8'), '<title>Custom $&</title><script src="story.js"></script>');
    assert.equal(await fs.promises.readFile(path.join(target, 'assets/player.js'), 'utf8'), '/* unchanged template asset */');
    assert.equal(await fs.promises.readFile(path.join(target, 'keep.txt'), 'utf8'), 'keep');
}));
test('web export rejects generated-file and asset destination symlinks before modifying their targets', () => fixture(async ({ root, template, exporter }) => {
    const unrelated = path.join(root, 'unrelated'); await fs.promises.writeFile(unrelated, 'original');
    for (const file of ['story.js', 'ink.js', 'index.html', 'assets/player.js']) {
        const target = path.join(root, file.replace(/\W/g, '_'));
        await fs.promises.mkdir(path.dirname(path.join(target, file)), { recursive: true });
        await fs.promises.symlink(unrelated, path.join(target, file));
        await assert.rejects(exporter.build(target, template), /symlink/i);
        assert.equal(await fs.promises.readFile(unrelated, 'utf8'), 'original');
    }
}));
test('story update preserves the wrapper and reports missing compiled input', () => fixture(async ({ root, exporter }) => {
    const target = path.join(root, 'existing.js'); await fs.promises.writeFile(target, 'old');
    await exporter.update(target);
    assert.equal(await fs.promises.readFile(target, 'utf8'), 'var storyContent = {"inkVersion":21,"root":["^Café"]}\n;');
    await fs.promises.unlink(path.join(root, 'compiled.json'));
    await assert.rejects(exporter.update(target), /ENOENT/);
}));
test('native JSON export keeps its exact content and releases its compiler grant on completion or cancellation', () => fixture(async ({ root }) => {
    const sent = []; let callback, canceled = false;
    const { project } = rendererExporter(root, 'chapter.ink', null, {
        compiler: { exportJson(compatible, done) { assert.equal(compatible, false); callback = done; return 'compiled-session'; } },
        ipc: { send: (...args) => sent.push(args), invoke: async () => ({ canceled, filePath: path.join(root, 'native.json') }) }
    });
    project.ready = true; project.mainInk.absolutePath = () => path.join(root, 'chapter.ink');
    project.export('json'); await callback(null, path.join(root, 'compiled.json'));
    assert.equal(await fs.promises.readFile(path.join(root, 'native.json'), 'utf8'), '{"inkVersion":21,"root":["^Café"]}\n');
    assert.deepEqual(sent, [['release-export', 'compiled-session']]);
    canceled = true; project.export('json'); await callback(null, path.join(root, 'compiled.json'));
    assert.deepEqual(sent, [['release-export', 'compiled-session'], ['release-export', 'compiled-session']]);
}));

test('web export without data skips compilation and does not release a nonexistent grant', async () => {
    const source = path.join(__dirname, '../renderer/inkProject.js'), realRequire = createRequire(source);
    let compiled = false; const sent = [], built = [];
    const context = { exports: {}, console, __dirname: path.dirname(source), setTimeout, clearTimeout, require(name) {
        if (name === 'electron') return { ipcRenderer: { on() {}, send: (...args) => sent.push(args), invoke: async name => name === 'showOpenDialog' ? { canceled: false, filePaths: ['/chosen'] } : undefined } };
        if (name === './i18n.js') return { _: value => value };
        if (name === './liveCompiler.js') return { LiveCompiler: { exportJson() { compiled = true; } } };
        if (['./editorView.js', './navView.js', './playerView.js', './inkFile.js'].includes(name)) return {};
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    const project = Object.create(context.exports.InkProject.prototype); project.ready = true; project.mainInk = {};
    project.buildForWeb = async (...args) => { built.push(args); return 'story.js'; };
    await project.export('web', { includeData: false });
    assert.equal(compiled, false); assert.equal(built.length, 1); assert.equal(built[0][1], '/chosen'); assert.deepEqual(sent, []);
});
