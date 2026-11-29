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
    await fs.promises.writeFile(f.compiled, '{"updated":true}');
    await f.handlers.get('update-web-story')(f.event, { sessionId: 'completed', target: path.join(output, script) });
    assert.equal(await fs.promises.readFile(path.join(output, script), 'utf8'), 'var storyContent = {"updated":true};');
}));
test('export handlers reject unregistered windows, subframes, foreign/missing artifacts and released grants', () => fixture(async f => {
    const request = { sessionId: 'completed', directory: path.join(f.root, 'web'), script: 'story.js', title: 'Title', target: path.join(f.root, 'story.js') };
    for (const name of ['build-web-game', 'update-web-story']) {
        const handler = f.handlers.get(name);
        await assert.rejects(handler({ sender: f.other, senderFrame: f.other.mainFrame }, request), /project window/);
        await assert.rejects(handler({ ...f.event, senderFrame: {} }, request), /project window/);
        await assert.rejects(handler({ sender: f.contents }, request), /project window/);
        await assert.rejects(handler(f.event, { ...request, sessionId: 'foreign' }), /completed export/);
    }
    f.release();
    await assert.rejects(f.handlers.get('build-web-game')(f.event, request), /completed export/);
    assert.equal(fs.existsSync(request.directory), false);
}));
test('host export validates generated names, output/source separation and existing regular update targets', () => fixture(async f => {
    const build = request => f.handlers.get('build-web-game')(f.event, { sessionId: 'completed', title: 'Title', ...request });
    await assert.rejects(build({ directory: path.join(f.root, 'web'), script: '../outside.js' }), /script filename/i);
    await assert.rejects(build({ directory: f.root, script: 'story.js' }), /Ink source/i);
    const target = path.join(f.root, 'linked.js'); await fs.promises.symlink(f.compiled, target);
    const update = target => f.handlers.get('update-web-story')(f.event, { sessionId: 'completed', target });
    await assert.rejects(update(target), /regular story script/i);
    await assert.rejects(update(f.root), /regular story script/i);
    await assert.rejects(update(path.join(f.root, 'missing.js')), /ENOENT/);
    assert.equal(await fs.promises.readFile(f.compiled, 'utf8'), '{}');
}));
