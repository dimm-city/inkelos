const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

async function fixture(run) {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'inky-artifact-test-'));
    const source = path.join(__dirname, '../main-process/inklecate.js'), realRequire = createRequire(source);
    const listeners = new Map(), children = [], owners = [0, 1].map(() => ({ send() {}, isDestroyed: () => false }));
    const context = { exports: {}, __dirname: path.dirname(source), console: { log() {}, error() {} },
        process: { platform: process.platform, env: { ...process.env, TMPDIR: root, temp: root } }, require(name) {
            if (name === 'electron') return { ipcMain: { on: (name, listener) => listeners.set(name, listener) } };
            if (name === 'child_process') return { spawn(binary, args) {
                const child = new EventEmitter();
                for (const stream of ['stdin', 'stdout', 'stderr']) {
                    child[stream] = new EventEmitter(); child[stream].setEncoding = () => {};
                    child[stream].write = () => {};
                }
                child.kill = () => {};
                child.output = args[args.indexOf('-o') + 1]; children.push(child); return child;
            } };
            return realRequire(name);
        } };
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    const compiler = context.exports.Inklecate;
    const compile = (id, owner = owners[0], extra = {}) => listeners.get('compile')({ sender: owner }, {
        namespace: 'project', sessionId: id, mainName: 'main.ink', updatedFiles: { 'main.ink': 'Hello\n-> END' }, export: true, ...extra
    });
    const complete = async (child, code = 0) => {
        if (code === 0) await fs.promises.writeFile(child.output, '{"inkVersion":21}');
        child.emit('close', code);
    };
    try { await run({ compiler, compile, complete, owners, children, root,
        release: (id, owner = owners[0]) => listeners.get('release-export')({ sender: owner }, id) });
    } finally { compiler.killSessions(); await fs.promises.rm(root, { recursive: true, force: true }); }
}
test('only completed successful compiler exports grant artifact access to their own window', () => fixture(async f => {
    f.compile('success');
    assert.throws(() => f.compiler.getExportArtifact('success', f.owners[0]), /completed export/);
    await f.complete(f.children[0]);
    assert.equal(f.compiler.getExportArtifact('success', f.owners[0]), f.children[0].output);
    assert.throws(() => f.compiler.getExportArtifact('success', f.owners[1]), /completed export/);
    f.compile('failed'); await f.complete(f.children[1], 1);
    assert.throws(() => f.compiler.getExportArtifact('failed', f.owners[0]), /completed export/);
}));
test('release revokes only the owning window grant and owner teardown clears remaining grants', () => fixture(async f => {
    f.compile('first'); await f.complete(f.children[0]);
    f.compile('second', f.owners[1]); await f.complete(f.children[1]);
    f.release('first', f.owners[1]);
    assert.equal(f.compiler.getExportArtifact('first', f.owners[0]), f.children[0].output);
    f.release('first');
    assert.throws(() => f.compiler.getExportArtifact('first', f.owners[0]), /completed export/);
    f.compiler.killSessions({ webContents: f.owners[0] });
    assert.equal(f.compiler.getExportArtifact('second', f.owners[1]), f.children[1].output);
    f.compiler.killSessions({ webContents: f.owners[1] });
    assert.throws(() => f.compiler.getExportArtifact('second', f.owners[1]), /completed export/);
}));
test('a second window cannot replace an existing export grant or use path traversal as a session', () => fixture(async f => {
    f.compile('owned'); await f.complete(f.children[0]);
    f.compile('owned', f.owners[1]);
    assert.equal(f.children.length, 1);
    assert.equal(f.compiler.getExportArtifact('owned', f.owners[0]), f.children[0].output);
    f.compile('../escape'); f.compile('other', f.owners[0], { namespace: '../outside' });
    assert.equal(f.children.length, 1);
}));
