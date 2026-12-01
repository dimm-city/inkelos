const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function rendererExporter(root, filename = 'chapter.ink', title = 'A title $& <café>', overrides = {}) {
    const source = path.join(__dirname, '../renderer/inkProject.js'), realRequire = createRequire(source);
    const contents = { mainFrame: {} }, handlers = new Map(), alerts = [];
    require('../main-process/webExporter.js').registerWebExportHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
        windows: { withWebContents: sender => sender === contents ? {} : null },
        compiler: { getExportArtifact: id => { assert.equal(id, 'completed'); return path.join(root, 'compiled.json'); } }
    });
    const ipc = { on() {}, invoke: (name, request) => handlers.get(name)({ sender: contents, senderFrame: contents.mainFrame }, request), ...overrides.ipc };
    const context = { exports: {}, __dirname: path.dirname(source), console, setTimeout, clearTimeout, alert: message => alerts.push(message), require(name) {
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
        alerts,
        build: (target, template, metadata) => project.buildForWeb('completed', target, template, metadata)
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

test('canceling the ZIP chooser never prepares narration or compiles, and a source save failure stops export', () => fixture(async ({ root }) => {
    let prepared = 0, canceled = true;
    const { project, alerts } = rendererExporter(root, 'story.ink', null, {
        compiler: { exportJson() { throw Error('must not compile'); } },
        ipc: { invoke: async name => { assert.equal(name, 'showSaveDialog'); return { canceled, filePath: path.join(root, 'game.zip') }; } }
    });
    project.ready = true; project.mainInk.absolutePath = () => path.join(root, 'story.ink');
    project.prepareNarration = async () => { prepared++; throw Error('source save failed'); };
    await project.export('web', { zip: true, generateNarration: true });
    assert.equal(prepared, 0); assert.deepEqual(alerts, []);
    canceled = false; await project.export('web', { zip: true, generateNarration: true });
    assert.equal(prepared, 1); assert.match(alerts[0], /source save failed/);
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

test('web export always compiles and releases its grant', () => fixture(async ({ root }) => {
    const sent = [], built = []; let callback;
    const { project } = rendererExporter(root, 'chapter.ink', null, {
        compiler: { exportJson(compatible, done) { assert.equal(compatible, true); callback = done; return 'compiled-session'; } },
        ipc: { send: (...args) => sent.push(args), invoke: async name => name === 'showOpenDialog' ? { canceled: false, filePaths: [path.join(root, 'site')] } : undefined }
    });
    project.ready = true;
    project.buildForWeb = async (...args) => { built.push(args); return 'story.js'; };
    await project.export('web', { includeData: false, includeTemplate: false });
    assert.equal(typeof callback, 'function');
    await callback(null, path.join(root, 'compiled.json'));
    assert.equal(built[0][0], 'compiled-session');
    assert.deepEqual(sent, [['release-export', 'compiled-session']]);
}));
