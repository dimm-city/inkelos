const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { _electron } = require('playwright-core');
const { closeElectron } = require('./electron-lifecycle.cjs');

describe('native update menus and document close safety', function() {
    this.timeout(30000);
    let root, app, page, diagnostics;
    const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));

    async function launch(reset = true) {
        if (reset) await fs.writeFile(path.join(root, 'profile/view-settings.json'),
            JSON.stringify({ theme: 'light', updates: { channel: 'stable', checkAutomatically: false } }));
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
        // Keep updater caches owned by this test, even when testing a real AppImage.
        env.XDG_CACHE_HOME = path.join(root, 'cache');
        app = await _electron.launch({
            executablePath: path.resolve(process.env.INKY_EXECUTABLE || process.env.ELECTRON_EXECUTABLE || require('electron')),
            args: [...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
                ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []),
                '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')],
            env, cwd: sourceRoot, chromiumSandbox: true
        });
        diagnostics = '';
        for (const stream of [app.process().stdout, app.process().stderr])
            stream?.on('data', value => { diagnostics = (diagnostics + value).slice(-5000); });
        page = await app.firstWindow();
        await page.waitForFunction(() => !!document.querySelector('.cm-content'));
        await app.evaluate(({ app, dialog }) => {
            const require = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json');
            global.updateDialogs = [];
            dialog.showMessageBox = async options => { global.updateDialogs.push(options); return { response: 1 }; };
            global.fetch = async () => ({ ok: true, json: async () => [] });
            const { AppUpdater } = require('electron-updater/out/AppUpdater');
            global.originalUpdateCheck = AppUpdater.prototype.checkForUpdates;
            global.updateConfigurations = [];
            AppUpdater.prototype.checkForUpdates = async function() {
                global.updateConfigurations.push({ channel: this.channel, allowPrerelease: this.allowPrerelease,
                    allowDowngrade: this.allowDowngrade, autoDownload: this.autoDownload, autoInstallOnAppQuit: this.autoInstallOnAppQuit });
                return null;
            };
        });
    }
    async function stop() {
        if (!app) return;
        const owned = app; app = null;
        await closeElectron(owned, async () => {
            for (const win of owned.windows()) await win.evaluate(() => {
                const project = require('./inkProject.js').InkProject.currentProject;
                if (project) project.hasUnsavedChanges = false;
            }).catch(() => {});
        });
    }
    async function waitForAction(label) {
        await app.evaluate(async ({ Menu }, label) => {
            const deadline = Date.now() + 5000;
            while (Date.now() < deadline) {
                const action = Menu.getApplicationMenu().items.find(item => item.role === 'help')
                    .submenu.items.find(item => item.label === 'Updates').submenu.items[0];
                if (action.label === label && action.enabled) return;
                await new Promise(resolve => setTimeout(resolve, 25));
            }
            throw new Error('Update action did not settle: ' + label + '\n' + JSON.stringify(global.updateDialogs));
        }, label).catch(error => { error.message += '\n' + diagnostics; throw error; });
    }
    before(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-updates-e2e-')); await fs.mkdir(path.join(root, 'profile')); });
    afterEach(stop);
    after(async () => { if (root) await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

    it('persists channel preferences and resets the real provider when returning to Stable', async () => {
        await launch();
        for (const label of ['Beta', 'Alpha', 'Stable', 'Beta']) {
            await app.evaluate(({ Menu }, label) => {
                const items = Menu.getApplicationMenu().items.find(item => item.role === 'help')
                    .submenu.items.find(item => item.label === 'Updates').submenu.items;
                items.find(item => item.label === 'Release Channel').submenu.items.find(item => item.label === label).click();
            }, label);
            await waitForAction('Check for Updates…');
        }
        const configurations = await app.evaluate(() => global.updateConfigurations);
        if (configurations.length) {
            assert.deepEqual(configurations.map(value => value.channel), ['beta', 'alpha', null, 'beta']);
            assert(configurations.every(value => !value.allowDowngrade && !value.autoDownload && !value.autoInstallOnAppQuit));
            assert.equal(configurations[2].allowPrerelease, false);
        }
        await stop(); await launch(false);
        // MenuItem objects are native; read the persisted values from the owned profile instead.
        const stored = JSON.parse(await fs.readFile(path.join(root, 'profile/view-settings.json'), 'utf8'));
        assert.deepEqual(stored.updates, { channel: 'beta', checkAutomatically: false });
        assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(item => item.role === 'help')
            .submenu.items.find(item => item.label === 'Updates').submenu.items.find(item => item.label === 'Release Channel')
            .submenu.items.find(item => item.label === 'Beta').checked), true);
    });

    it('never installs after Cancel or a canceled Save As, then installs only after document closure', async function() {
        await launch();
        const native = await app.evaluate(({ app }) => app.isPackaged && process.platform === 'linux' && !!process.env.APPIMAGE);
        if (!native) this.skip(); // The native backend is active in the Linux release AppImage.
        await app.evaluate(({ app, dialog }) => {
            const require = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json');
            const { AppUpdater } = require('electron-updater/out/AppUpdater');
            const { BaseUpdater } = require('electron-updater/out/BaseUpdater');
            const version = require('semver').inc(app.getVersion(), 'patch');
            global.installCalls = 0; global.closeResponse = 2;
            AppUpdater.prototype.checkForUpdates = async function() { this.emit('update-available', { version }); };
            AppUpdater.prototype.downloadUpdate = async function() { this.emit('update-downloaded', { version }); return []; };
            BaseUpdater.prototype.quitAndInstall = function() { global.installCalls++; };
            dialog.showMessageBox = async options => {
                global.updateDialogs.push(options);
                return { response: options.title === 'Update Available' || options.title === 'Update Ready' ? 0 : global.closeResponse };
            };
            dialog.showSaveDialog = async () => ({ canceled: true });
        });
        await page.evaluate(() => require('./editorView.js').EditorView.setValue('A new unsaved story.\n-> END\n'));
        await page.waitForFunction(() => require('./inkProject.js').InkProject.currentProject.hasUnsavedChanges);
        await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(item => item.role === 'help')
            .submenu.items.find(item => item.label === 'Updates').submenu.items[0].click());
        await waitForAction('Restart and Update…');
        assert.equal(await app.evaluate(() => global.installCalls), 0);
        assert.equal(await page.evaluate(() => require('./inkProject.js').InkProject.currentProject.hasUnsavedChanges), true);
        await app.evaluate(({ Menu }) => {
            global.closeResponse = 0;
            Menu.getApplicationMenu().items.find(item => item.role === 'help')
                .submenu.items.find(item => item.label === 'Updates').submenu.items[0].click();
        });
        await waitForAction('Restart and Update…');
        assert.equal(await app.evaluate(() => global.installCalls), 0);
        assert.equal(await page.evaluate(() => require('./inkProject.js').InkProject.currentProject.hasUnsavedChanges), true);
        const closed = page.waitForEvent('close');
        await app.evaluate(({ Menu }) => {
            global.closeResponse = 1;
            Menu.getApplicationMenu().items.find(item => item.role === 'help')
                .submenu.items.find(item => item.label === 'Updates').submenu.items[0].click();
        });
        await closed;
        await app.evaluate(async () => {
            const deadline = Date.now() + 5000;
            while (!global.installCalls && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
        });
        assert.equal(await app.evaluate(() => global.installCalls), 1);
    });

    it('verifies a real download checksum and permits retry without installing on normal quit', async function() {
        await launch();
        const native = await app.evaluate(({ app }) => app.isPackaged && process.platform === 'linux' && !!process.env.APPIMAGE);
        if (!native) this.skip();
        const version = require('semver').inc(await app.evaluate(({ app }) => app.getVersion()), 'patch');
        // A harmless payload exercises the real downloader; never execute this fixture.
        const payload = Buffer.from('isolated updater integrity fixture\n'), file = 'fixture.AppImage';
        const sha512 = createHash('sha512').update(payload).digest('base64');
        const manifest = JSON.stringify({ version, files: [{ url: file, sha512, size: payload.length }], path: file, sha512 });
        let corrupt = true, downloads = 0;
        const server = http.createServer((request, response) => {
            const pathname = new URL(request.url, 'http://localhost').pathname;
            if (pathname.endsWith('.yml')) response.end(manifest);
            else if (pathname === '/' + file) {
                downloads++;
                response.end(corrupt ? Buffer.alloc(payload.length) : payload);
            } else { response.statusCode = 404; response.end(); }
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        try {
            await app.evaluate(({ app, dialog }, url) => {
                const require = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json');
                const { AppUpdater } = require('electron-updater/out/AppUpdater');
                AppUpdater.prototype.checkForUpdates = global.originalUpdateCheck;
                const setFeedURL = AppUpdater.prototype.setFeedURL;
                AppUpdater.prototype.setFeedURL = function() {
                    setFeedURL.call(this, { provider: 'generic', url });
                    this.disableDifferentialDownload = true;
                };
                dialog.showMessageBox = async options => {
                    global.updateDialogs.push(options);
                    return { response: options.title === 'Update Available' ? 0 : 1 };
                };
            }, `http://127.0.0.1:${server.address().port}/`);
            await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(item => item.role === 'help')
                .submenu.items.find(item => item.label === 'Updates').submenu.items[0].click());
            await waitForAction(`Download Inkelos ${version}…`);
            assert(await app.evaluate(() => global.updateDialogs.some(value => /Could not download/.test(value.message))));
            corrupt = false;
            await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(item => item.role === 'help')
                .submenu.items.find(item => item.label === 'Updates').submenu.items[0].click());
            await waitForAction('Restart and Update…');
            assert.equal(downloads, 2);
            assert.equal(await app.evaluate(() => global.updateDialogs.filter(value => value.title === 'Update Ready').length), 1);
            // A regular quit must not try to execute the staged fixture.
            await stop();
        } finally {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }
    });
});
