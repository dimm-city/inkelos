const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const yauzl = require('yauzl');
const { registerWebExportHandlers } = require('../main-process/webExporter');

function readZip(file) {
    return new Promise((resolve, reject) => {
        yauzl.open(file, { lazyEntries: true }, (error, zip) => {
            if (error) return reject(error);
            const files = {};
            zip.on('error', reject); zip.on('end', () => resolve(files));
            zip.on('entry', entry => zip.openReadStream(entry, (error, stream) => {
                if (error) return reject(error);
                const chunks = [];
                stream.on('error', reject); stream.on('data', chunk => chunks.push(chunk));
                stream.on('end', () => { files[entry.fileName] = Buffer.concat(chunks); zip.readEntry(); });
            }));
            zip.readEntry();
        });
    });
}

test('ZIP exports contain only this export, retain paths and bytes, and preserve an existing ZIP on failure', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-zip-'));
    try {
        const compiled = path.join(root, 'compiled.json'), main = path.join(root, 'story.ink');
        await fs.writeFile(compiled, '{}'); await fs.writeFile(main, 'Source must stay private');
        await fs.mkdir(path.join(root, 'media'));
        const image = Buffer.from([0, 1, 128, 255]); await fs.writeFile(path.join(root, 'media/cover.png'), image);
        await fs.writeFile(path.join(root, '.env'), 'secret');
        const sender = { mainFrame: {} }, event = { sender, senderFrame: sender.mainFrame }, handlers = new Map();
        const win = { mainInkAbsPath: main, webExport: { zip: true, includeTemplate: false } };
        registerWebExportHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
            windows: { withWebContents: () => win }, compiler: { getExportArtifact: () => compiled }
        });
        const archive = path.join(root, 'game.zip');
        const build = () => handlers.get('build-web-game')(event, { sessionId: 'done', archive, script: 'story.js' });
        await build();
        let files = await readZip(archive);
        assert.deepEqual(Object.keys(files).sort(), ['media/cover.png', 'story.js']);
        assert.deepEqual(files['media/cover.png'], image); assert.equal(files['story.js'].toString(), 'var storyContent = {};');
        win.webExport.includeTemplate = true;
        await build(); files = await readZip(archive);
        assert(files['index.html']); assert(files['ink.js']); assert(files['main.js']);
        assert.deepEqual(files['ink.js'], await fs.readFile(require.resolve('inkjs')));
        const previous = await fs.readFile(archive);
        win.webExport.template = null;
        await fs.symlink(compiled, path.join(root, 'media/link.png'));
        await assert.rejects(build(), /symlink/);
        assert.deepEqual(await fs.readFile(archive), previous);
        assert.equal((await fs.readdir(root)).some(name => name.endsWith('.tmp')), false);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('ZIP publication rejects destination symlinks and removes temporary files after an input error', async () => {
    const { zipDirectory } = require('../main-process/exportZip');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-zip-fail-'));
    try {
        const stage = path.join(root, 'stage'); await fs.mkdir(stage); await fs.writeFile(path.join(stage, 'story.js'), 'data');
        const outside = path.join(root, 'outside'); await fs.writeFile(outside, 'keep');
        const archive = path.join(root, 'game.zip'); await fs.symlink(outside, archive);
        await assert.rejects(zipDirectory(stage, archive), /symlink/);
        assert.equal(await fs.readFile(outside, 'utf8'), 'keep');
        await fs.unlink(archive); await fs.mkdir(path.join(stage, 'link')); await fs.symlink(outside, path.join(stage, 'link/unsafe'));
        await assert.rejects(zipDirectory(stage, archive), /symlink/);
        assert.equal((await fs.readdir(root)).some(name => name.endsWith('.tmp')), false);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a streaming input failure cleans the partial archive and preserves the previous ZIP', async function() {
    if (process.platform === 'win32') return this.skip(); // chmod cannot deny reads there.
    const { zipDirectory } = require('../main-process/exportZip');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-zip-read-'));
    const source = path.join(root, 'source'), file = path.join(source, 'private.txt');
    try {
        await fs.mkdir(source); await fs.writeFile(file, 'unreadable', { mode: 0o000 });
        const archive = path.join(root, 'game.zip'); await fs.writeFile(archive, 'previous ZIP');
        await assert.rejects(zipDirectory(source, archive), /EACCES/);
        assert.equal(await fs.readFile(archive, 'utf8'), 'previous ZIP');
        assert.deepEqual((await fs.readdir(root)).sort(), ['game.zip', 'source']);
    } finally { await fs.chmod(file, 0o644); await fs.rm(root, { recursive: true, force: true }); }
});

test('ZIP export accepts a canonical destination below a symlinked ancestor, like system temporary paths', async () => {
    const { zipDirectory } = require('../main-process/exportZip');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-zip-parent-'));
    try {
        const stage = path.join(root, 'stage'); await fs.mkdir(stage); await fs.writeFile(path.join(stage, 'story.js'), 'data');
        await fs.mkdir(path.join(root, 'real/output'), { recursive: true });
        await fs.symlink(path.join(root, 'real'), path.join(root, 'alias'), 'junction');
        await zipDirectory(stage, path.join(root, 'alias/output/game.zip'));
        assert.equal((await readZip(path.join(root, 'real/output/game.zip')))['story.js'].toString(), 'data');
    } finally { await fs.rm(root, { recursive: true, force: true }); }
});
