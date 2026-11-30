const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

describe('renderer crash recovery ownership', function() {
    this.timeout(30000);
    it('offers the confirmed untitled checkpoint in a new window while the crashed window stays open', async function() {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-renderer-crash-'));
        const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));
        let app, fresh;
        try {
            const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
            app = await _electron.launch({
                executablePath: path.resolve(process.env.INKY_EXECUTABLE || process.env.ELECTRON_EXECUTABLE || require('electron')),
                args: [...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
                    ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []),
                    '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')],
                cwd: sourceRoot, env, chromiumSandbox: true
            });
            const original = await app.firstWindow();
            await original.locator('#editor .cm-content').waitFor({ state: 'attached' });
            await original.waitForFunction(() => !!require('./inkProject.js').InkProject.currentProject?.recovery);
            const text = 'A checkpoint survives this renderer crash.\n-> END\n';
            await original.evaluate(text => require('./editorView.js').EditorView.setValue(text), text);
            const recoveryDirectory = path.join(await app.evaluate(({ app }) => app.getPath('userData')), 'recovery');
            await original.waitForFunction(({directory, text}) => {
                const fs = require('fs');
                try { return fs.readdirSync(directory).filter(name => name.endsWith('.json')).some(name =>
                    JSON.parse(fs.readFileSync(directory + '/' + name, 'utf8')).files.some(file => file.text === text)); }
                catch { return false; }
            }, {directory: recoveryDirectory, text});
            const originalId = await (await app.browserWindow(original)).evaluate(window => window.id);
            // Documented Electron API emits render-process-gone without destroying WebContents.
            // https://www.electronjs.org/docs/latest/api/web-contents#contentsforcefullycrashrenderer
            await app.evaluate(({ BrowserWindow }, id) => {
                const contents = BrowserWindow.fromId(id).webContents;
                global.inkyRendererCrashReason = new Promise(resolve => {
                    contents.once('render-process-gone', (event, details) => resolve(details.reason));
                });
                // Return from CDP evaluation before crashing; synchronous crash can
                // strand Playwright's in-flight Electron evaluation response.
                setImmediate(() => contents.forcefullyCrashRenderer());
            }, originalId);
            const reason = await app.evaluate(() => global.inkyRendererCrashReason);
            assert(['crashed', 'killed'].includes(reason), 'Expected a real renderer crash, received: ' + reason);
            assert.equal(await app.evaluate(({ BrowserWindow }, id) => {
                const window = BrowserWindow.fromId(id);
                return !!window && !window.isDestroyed() && window.webContents.isCrashed();
            }, originalId), true);
            // A fresh Page is deliberate: Playwright retains the old Page's crashed state.
            const opened = app.waitForEvent('window');
            await app.evaluate(({ Menu }) => {
                const file = Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'File');
                const create = file.submenu.items.find(item => item.label === 'New Project');
                setImmediate(() => create.click());
            });
            fresh = await opened;
            await fresh.locator('#editor .cm-content').waitFor({ state: 'attached' });
            await fresh.locator('#author-status [data-action=restore]').waitFor({state: 'visible', timeout: 10000});
            assert.notEqual(await fresh.evaluate(() => require('./editorView.js').EditorView.getValue()), text);
            await fresh.locator('#author-status [data-action=restore]').click();
            await fresh.waitForFunction(text => require('./editorView.js').EditorView.getValue() === text, text);
            assert.equal(await fresh.evaluate(() => require('./inkProject.js').InkProject.currentProject.hasUnsavedChanges), true);
            assert.equal(await app.evaluate(({ BrowserWindow }, id) => !!BrowserWindow.fromId(id), originalId), true,
                'The original crashed window must still exist when another window restores its checkpoint');
            const closed = await app.evaluate(({ BrowserWindow }, id) => new Promise(resolve => {
                const window = BrowserWindow.fromId(id);
                const done = () => { clearTimeout(timer); resolve(true); };
                const timer = setTimeout(() => { window.removeListener('closed', done); resolve(false); }, 3000);
                window.once('closed', done);
                window.close();
            }), originalId);
            // Bound failure cleanup so a regression cannot strand the test app.
            if (!closed) app.process().kill('SIGKILL');
            assert.equal(closed, true, 'The restored author must be able to close the old crashed window normally');
        } finally {
            if (fresh && !fresh.isClosed()) await fresh.evaluate(() => {
                const project = require('./inkProject.js').InkProject.currentProject;
                if (project) project.hasUnsavedChanges = false;
            }).catch(() => {});
            if (app) {
                await app.close().catch(() => {});
            }
            await fs.rm(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
        }
    });
});
