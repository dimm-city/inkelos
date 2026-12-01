const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function fixture(run) {
    const { registerWebExportHandlers } = require('../main-process/webExporter.js');
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'inky-export-handler-'));
    try {
        const compiled = path.join(root, 'compiled.json'); await fs.promises.writeFile(compiled, '{}');
        const contents = { mainFrame: {} }, other = { mainFrame: {} }, handlers = new Map();
        const win = { mainInkAbsPath: path.join(root, 'source', 'game.ink') };
        let granted = true;
        registerWebExportHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
            windows: { withWebContents: sender => sender === contents ? win : null },
            compiler: { getExportArtifact(id, sender) {
                if (granted && id === 'completed' && sender === contents) return compiled;
                throw new Error('No completed export belongs to this window.');
            } }
        });
        await run({ root, compiled, contents, other, handlers, win,
            event: { sender: contents, senderFrame: contents.mainFrame }, release: () => granted = false });
    } finally { await fs.promises.rm(root, { recursive: true, force: true }); }
}
test('main-frame project export handlers resolve only owned completed artifacts, ignoring supplied source paths', () => fixture(async f => {
    const output = path.join(f.root, 'web');
    const script = await f.handlers.get('build-web-game')(f.event, {
        sessionId: 'completed', directory: output, script: 'chapter.js', title: 'Title', jsonFilePath: '/not/a/compiler/artifact'
    });
    assert.equal(script, 'chapter.js');
    assert.equal(await fs.promises.readFile(path.join(output, script), 'utf8'), 'var storyContent = {};');
}));
test('export handlers reject unregistered windows, subframes, foreign/missing artifacts and released grants', () => fixture(async f => {
    const request = { sessionId: 'completed', directory: path.join(f.root, 'web'), script: 'story.js', title: 'Title' };
    const handler = f.handlers.get('build-web-game');
    await assert.rejects(handler({ sender: f.other, senderFrame: f.other.mainFrame }, request), /project window/);
    await assert.rejects(handler({ ...f.event, senderFrame: {} }, request), /project window/);
    await assert.rejects(handler({ sender: f.contents }, request), /project window/);
    await assert.rejects(handler(f.event, { ...request, sessionId: 'foreign' }), /completed export/);
    f.release();
    await assert.rejects(f.handlers.get('build-web-game')(f.event, request), /completed export/);
    assert.equal(fs.existsSync(request.directory), false);
}));
test('host export validates generated names, output/source separation', () => fixture(async f => {
    const build = request => f.handlers.get('build-web-game')(f.event, { sessionId: 'completed', title: 'Title', ...request });
    await assert.rejects(build({ directory: path.join(f.root, 'web'), script: '../outside.js' }), /script filename/i);
    await assert.rejects(build({ directory: f.root, script: 'story.js' }), /Ink source/i);
}));

test('configured export copies glob matches as-is without a template or media interpretation', () => fixture(async f => {
    const source = path.dirname(f.win.mainInkAbsPath);
    await fs.promises.mkdir(path.join(source, 'media'), { recursive: true });
    await fs.promises.mkdir(path.join(source, 'audio'));
    const inputs = { 'media/picture.bin': 'any matching file', 'audio/one.wav': 'recording one', 'audio/two.wav': 'recording two', 'story-assets.json': '{"seed":2}' };
    for (const [name, data] of Object.entries(inputs)) await fs.promises.writeFile(path.join(source, name), data);
    await fs.promises.writeFile(path.join(source, '.env'), 'not selected');
    f.win.webExport = { includeTemplate: false, include: ['media/**', 'audio/**', 'story-assets.json'] };
    const directory = path.join(f.root, 'site');
    await f.handlers.get('build-web-game')(f.event, { sessionId: 'completed', directory, template: '/unavailable', script: 'ignored.js' });
    assert.equal(await fs.promises.readFile(path.join(directory, 'story.js'), 'utf8'), 'var storyContent = {};');
    for (const [name, data] of Object.entries(inputs)) assert.equal(await fs.promises.readFile(path.join(directory, name), 'utf8'), data);
    assert.deepEqual((await fs.promises.readdir(directory)).sort(), ['audio', 'media', 'story-assets.json', 'story.js']);
}));

test('every configured export requires a completed compilation and replaces the story data', () => fixture(async f => {
    const directory = path.join(f.root, 'site'); await fs.promises.mkdir(directory);
    await fs.promises.writeFile(path.join(directory, 'story.js'), 'working data');
    // An obsolete/unknown setting cannot suppress compiled data.
    f.win.webExport = { includeData: false, includeTemplate: false, include: [] };
    const build = sessionId => f.handlers.get('build-web-game')(f.event, { sessionId, directory });
    await assert.rejects(build(null), /compiler export session/);
    assert.equal(await fs.promises.readFile(path.join(directory, 'story.js'), 'utf8'), 'working data');
    await build('completed');
    assert.equal(await fs.promises.readFile(path.join(directory, 'story.js'), 'utf8'), 'var storyContent = {};');
    f.release();
    await assert.rejects(build('completed'), /completed export/);
}));

test('default media globs and an explicit empty list do exactly what they configure', () => fixture(async f => {
    const source = path.dirname(f.win.mainInkAbsPath); await fs.promises.mkdir(path.join(source, 'media'), { recursive: true });
    await fs.promises.writeFile(path.join(source, 'media/cover.png'), 'picture');
    const first = path.join(f.root, 'first'), second = path.join(f.root, 'second');
    f.win.webExport = { includeTemplate: false };
    await f.handlers.get('build-web-game')(f.event, { sessionId: 'completed', directory: first });
    assert.equal(await fs.promises.readFile(path.join(first, 'media/cover.png'), 'utf8'), 'picture');
    f.win.webExport.include = [];
    await f.handlers.get('build-web-game')(f.event, { sessionId: 'completed', directory: second });
    assert.deepEqual(await fs.promises.readdir(second), ['story.js']);
}));

test('copy globs reject symlinks before modifying an export and never recurse into its destination', () => fixture(async f => {
    const source = path.dirname(f.win.mainInkAbsPath), directory = path.join(source, 'site');
    await fs.promises.mkdir(path.join(source, 'media'), { recursive: true }); await fs.promises.mkdir(directory);
    await fs.promises.writeFile(path.join(directory, 'story.js'), 'working');
    await fs.promises.symlink(f.compiled, path.join(source, 'media/link.png'));
    f.win.webExport = { includeTemplate: false };
    const build = () => f.handlers.get('build-web-game')(f.event, { sessionId: 'completed', directory });
    await assert.rejects(build(), /symlink/i);
    assert.equal(await fs.promises.readFile(path.join(directory, 'story.js'), 'utf8'), 'working');
    await fs.promises.unlink(path.join(source, 'media/link.png'));
    await fs.promises.writeFile(path.join(source, 'media/real.png'), 'picture');
    f.win.webExport.include = ['**/*']; await build();
    assert.equal(fs.existsSync(path.join(directory, 'site')), false);
    assert.equal(await fs.promises.readFile(path.join(directory, 'media/real.png'), 'utf8'), 'picture');
}));
