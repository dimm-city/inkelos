const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { terminateElectron, closeElectron } = require('./electron-lifecycle.cjs');
const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));
let app, root, profile;
async function launch() {
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({ executablePath: path.resolve(process.env.INKY_EXECUTABLE || require('electron')),
        args: [...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
            ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []), '--disable-gpu', '--user-data-dir=' + profile],
        cwd: sourceRoot, env, chromiumSandbox: true });
    const page = await app.firstWindow(); await page.locator('#editor .cm-content').waitFor({ state: 'attached' }); await page.waitForFunction(() => !!require('./inkProject.js').InkProject.currentProject?.recovery);
    await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); dialog.showMessageBox = async () => ({ response: 1 }); });
    return page;
}
async function open(filename) {
    const opened = app.waitForEvent('window');
    await app.evaluate(({ dialog, Menu }, filename) => {
        dialog.showOpenDialogSync = () => [filename];
        const item = Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'File').submenu.items.find(item => item.label === 'Open...');
        setImmediate(() => item.click());
    }, filename);
    const page = await opened; page.setDefaultTimeout(10000);
    await page.locator('#editor .cm-content').waitFor({ state: 'attached' });
    const expectedFiles = (await fs.readFile(filename, 'utf8')).includes('INCLUDE ') ? 2 : 1;
    await page.waitForFunction(({ expectedFiles, filename }) => {
        const project = require('./inkProject.js').InkProject.currentProject;
        return project?.ready && project.mainInk.absolutePath() === filename && project.files.length >= expectedFiles && project.files.every(file => !file.isLoading);
    }, { expectedFiles, filename });
    return page;
}
async function edit(page, filename, text) {
    await page.evaluate(({ filename, text }) => {
        const project = require('./inkProject.js').InkProject.currentProject;
        if (filename) project.showInkFile(filename);
        require('./editorView.js').EditorView.setValue(text);
    }, { filename, text });
}
async function snapshot(page, text) {
    const directory = path.join(await app.evaluate(({ app }) => app.getPath('userData')), 'recovery');
    await page.waitForFunction(({ directory, text }) => {
        const fs = require('fs');
        try { return fs.readdirSync(directory).filter(name => name.endsWith('.json')).some(name => JSON.parse(fs.readFileSync(directory + '/' + name, 'utf8')).files.some(file => file.text === text)); }
        catch { return false; }
    }, { directory, text }, { timeout: 10000 });
}
async function crash() {
    await terminateElectron(app); app = null;
}
async function value(page) { return page.evaluate(() => require('./editorView.js').EditorView.getValue()); }

describe('source persistence and crash recovery', function() {
    this.timeout(30000);
    beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-persistence-e2e-')); profile = path.join(root, 'profile'); });
    afterEach(async function() {
        try {
            if (app) {
                const closing = app; app = null;
                await closeElectron(closing, async () => {
                    if (this.currentTest.state === 'failed') for (const page of closing.windows()) console.log('Persistence failure state:', await page.evaluate(() => ({ status: document.querySelector('#author-status')?.textContent, files: require('./inkProject.js').InkProject.currentProject.files.map(file => ({ name: file.relativePath(), dirty: file.hasUnsavedChanges, state: file.saveState, conflict: file.externalConflict, text: file.getValue(), disk: file.diskContent })) })).catch(error => error.message));
                    for (const page of closing.windows()) await page.evaluate(() => { const project = require('./inkProject.js').InkProject.currentProject; if (project) project.hasUnsavedChanges = false; }).catch(() => {});
                    await closing.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) if (window.webContents.isCrashed()) window.destroy(); });
                });
            }
        } finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    });
    it('recovers an untitled story after forced app termination and keeps canceled saves dirty', async () => {
        let page = await launch(); const text = 'Recovered untitled story.\n-> END\n'; await edit(page, null, text); await snapshot(page, text);
        await crash(); page = await launch();
        await page.locator('#author-status [data-action=restore]').waitFor({ state: 'visible' });
        assert.notEqual(await value(page), text);
        await page.locator('#author-status [data-action=restore]').click();
        await page.waitForFunction(text => require('./editorView.js').EditorView.getValue() === text, text);
        assert.equal(await page.evaluate(() => require('./inkProject.js').InkProject.currentProject.hasUnsavedChanges), true);
        await page.locator('#author-status [data-action=save]').click();
        await page.waitForFunction(() => document.querySelector('#author-status').dataset.phase === 'dirty');
        assert.equal(await value(page), text); await snapshot(page, text);
    });
    it('recovers main/includes for two projects, exposes changed disk without preview, and supports Keep/Save or Discard', async function() {
        // Multiple packaged app launches can exceed 30s on the macOS CI runner.
        this.timeout(60000);
        await launch(); const a = path.join(root, 'a'), b = path.join(root, 'b');
        for (const directory of [a, b]) { await fs.mkdir(directory); await fs.writeFile(path.join(directory, 'story.ink'), 'INCLUDE chapter.ink\nMain on disk.\n-> END\n'); await fs.writeFile(path.join(directory, 'chapter.ink'), 'Chapter on disk.\n'); }
        const mainText = 'INCLUDE chapter.ink\nRecovered main.\n-> END\n', chapterText = 'Recovered chapter.\n', otherText = 'Other project unsaved.\n-> END\n';
        let pageA = await open(path.join(a, 'story.ink')); await edit(pageA, 'story.ink', mainText); await edit(pageA, 'chapter.ink', chapterText); await snapshot(pageA, chapterText);
        let pageB = await open(path.join(b, 'story.ink')); await edit(pageB, 'story.ink', otherText); await snapshot(pageB, otherText);
        await crash(); await fs.writeFile(path.join(a, 'chapter.ink'), 'External after crash.\n'); await launch();
        pageA = await open(path.join(a, 'story.ink')); pageB = await open(path.join(b, 'story.ink'));
        await pageA.locator('#author-status [data-action=restore]').click();
        await pageA.waitForFunction(() => document.querySelector('#author-status').dataset.phase === 'conflict');
        assert.equal(await value(pageA), chapterText);
        assert.equal(await fs.readFile(path.join(a, 'story.ink'), 'utf8'), 'INCLUDE chapter.ink\nMain on disk.\n-> END\n');
        assert.equal(await fs.readFile(path.join(a, 'chapter.ink'), 'utf8'), 'External after crash.\n');
        await pageA.locator('#author-status [data-action=keep]').click(); await pageA.locator('#author-status [data-action=save]').click();
        await pageA.waitForFunction(() => document.querySelector('#author-status').dataset.phase === 'saved');
        assert.equal(await fs.readFile(path.join(a, 'story.ink'), 'utf8'), mainText); assert.equal(await fs.readFile(path.join(a, 'chapter.ink'), 'utf8'), chapterText);
        await pageB.locator('#author-status [data-action=discard]').click();
        assert.equal(await value(pageB), 'INCLUDE chapter.ink\nMain on disk.\n-> END\n');
        const directory = path.join(await app.evaluate(({ app }) => app.getPath('userData')), 'recovery');
        const remaining = (await fs.readdir(directory)).filter(name => name.endsWith('.json'));
        assert.deepEqual(remaining, []);
    });
    it('a real source permission error names the file and retains unsaved text', async function() {
        if (process.platform === 'win32') this.skip();
        await launch(); const target = path.join(root, 'story.ink'); await fs.writeFile(target, 'Before.\n-> END\n');
        const page = await open(target); await edit(page, null, 'Unsaved edits.\n-> END\n'); await fs.chmod(target, 0o400);
        try {
            await page.locator('#author-status [data-action=save]').click();
            await page.waitForFunction(() => document.querySelector('#author-status').dataset.phase === 'failed');
            assert.match(await page.locator('.author-status-message').textContent(), /story.ink/);
            assert.equal(await fs.readFile(target, 'utf8'), 'Before.\n-> END\n'); assert.equal(await value(page), 'Unsaved edits.\n-> END\n');
        } finally { await fs.chmod(target, 0o600); }
    });
});
