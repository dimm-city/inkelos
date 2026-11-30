const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright-core');
const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));
const story = '# title: Preview journey\nVAR coins = 0\nA lantern glows.\n* [Enter]\n  ~ coins = 7\n  -> shop\n=== shop ===\nCoins: {coins}.\n+ [Count]\n  ~ coins += 1\n  -> shop\n* [Leave]\n  -> END\n';
describe('embedded Debug and Web author workflow', function() {
    this.timeout(45000);
    it('retains independent playthroughs, updates saved sources and targets the visible runtime', async function() {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-embedded-test-'));
        let app, page;
        try {
            const filename = path.join(root, 'project', 'story.ink');
            await fs.mkdir(path.dirname(filename));
            await fs.writeFile(filename, story);
            const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
            app = await _electron.launch({
                executablePath: path.resolve(process.env.INKY_EXECUTABLE || process.env.ELECTRON_EXECUTABLE || require('electron')),
                args: [...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
                    ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []),
                    '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')],
                env, cwd: sourceRoot, chromiumSandbox: true
            });
            const initial = await app.firstWindow();
            await initial.waitForFunction(() => document.querySelector('.cm-content'));
            await app.evaluate(({ shell, dialog }) => {
                global.previewTestUrls = [];
                shell.openExternal = async url => { global.previewTestUrls.push(url); };
                dialog.showMessageBox = async () => ({ response: 0 });
            });
            const opened = app.waitForEvent('window');
            await app.evaluate(({ dialog, Menu }, filename) => {
                dialog.showOpenDialogSync = () => [filename];
                const item = Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'File')
                    .submenu.items.find(item => item.label === 'Open...');
                setImmediate(() => item.click());
            }, filename);
            page = await opened;
            await page.locator('#editor .cm-content').waitFor({ state: 'attached' });
            await page.waitForFunction(() => require('./inkProject.js').InkProject.currentProject?.ready);
            await (await app.browserWindow(page)).evaluate(window => window.focus());
            await page.waitForFunction(() => [...document.querySelectorAll('#player .innerText.active p')].some(p =>
                p.textContent.trim() === 'A lantern glows.' && getComputedStyle(p).opacity === '1'));
            await page.waitForFunction(() => document.querySelector('#compile-status').textContent === 'Ready' &&
                [...document.querySelectorAll('#player .innerText.active p.choice')].some(p => getComputedStyle(p).opacity === '1'));
            await page.evaluate(() => {
                const ipc = require('electron').ipcRenderer, send = ipc.send.bind(ipc);
                window.previewTestIpc = [];
                ipc.send = (...args) => { window.previewTestIpc.push(args); return send(...args); };
            });
            const debug = page.locator('#player .innerText.active');
            await debug.getByText('Enter', { exact: true }).click();
            await debug.getByText('Coins: 7.', { exact: true }).waitFor();
            await page.getByRole('button', { name: 'Preview', exact: true }).click();
            const frame = page.frameLocator('#web-preview iframe');
            await frame.getByText('Enter', { exact: true }).click();
            await frame.getByText('Count', { exact: true }).click();
            await frame.getByText('Coins: 8.', { exact: true }).waitFor();
            assert.deepEqual(await app.evaluate(() => global.previewTestUrls), [], 'Embedded selection must not open the browser');
            assert.equal(await page.locator('.step-back').isVisible(), false);
            const windowId = await (await app.browserWindow(page)).evaluate(window => window.id);
            await app.evaluate(({ Menu, BrowserWindow }, windowId) => {
                const story = Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'Story');
                const watch = story.submenu.items.find(item => item.label === 'Add watch expression...');
                watch.click(watch, BrowserWindow.fromId(windowId));
            }, windowId);
            await page.getByRole('textbox', { name: 'Watch expression' }).waitFor();
            assert.equal(await page.getByRole('button', { name: 'Debug', exact: true }).getAttribute('aria-pressed'), 'true');
            await page.locator('.expressionWatch .removeButton').click();
            await debug.getByText('Coins: 7.', { exact: true }).waitFor();
            assert.equal(await page.locator('.step-back').isVisible(), true);
            await page.getByRole('button', { name: 'Preview', exact: true }).click();
            await frame.getByText('Coins: 8.', { exact: true }).waitFor();
            await page.evaluate(text => require('./editorView.js').EditorView.setValue(text), story.replace('Coins:', 'Balance:'));
            await page.locator('.preview-status').filter({ hasText: 'Save to update' }).waitFor();
            const geometry = await page.evaluate(() => ({
                toolbar: document.querySelector('#toolbar').getBoundingClientRect().bottom,
                statusTop: document.querySelector('#author-status').getBoundingClientRect().top,
                statusBottom: document.querySelector('#author-status').getBoundingClientRect().bottom,
                main: document.querySelector('#main').getBoundingClientRect().bottom
            }));
            assert(geometry.statusTop >= geometry.toolbar - 1, 'File status overlaps the toolbar');
            assert(geometry.statusTop >= geometry.main - 1, 'File status overlays the editor/preview');
            await frame.getByText('Coins: 8.', { exact: true }).waitFor();
            const save = () => page.evaluate(() => new Promise(resolve => require('./inkProject.js').InkProject.currentProject.save(resolve)));
            assert.equal(await save(), true);
            await frame.getByText('Balance: 8.', { exact: true }).waitFor();
            // Failed saved builds keep the currently playing last-good game.
            await page.evaluate(text => require('./editorView.js').EditorView.setValue(text), story.replace('-> shop', '-> missing'));
            assert.equal(await save(), true);
            await page.locator('.preview-status').filter({ hasText: 'last successful' }).waitFor();
            await frame.getByText('Balance: 8.', { exact: true }).waitFor();
            await page.evaluate(text => require('./editorView.js').EditorView.setValue(text), story.replace('Coins:', 'Balance:'));
            assert.equal(await save(), true);
            await page.locator('.preview-status').waitFor({ state: 'hidden' });
            await (await app.browserWindow(page)).evaluate(window => window.setSize(900, 730));
            await frame.getByText('Balance: 8.', { exact: true }).waitFor();
            await page.locator('#web-status summary').click();
            await page.locator('.browser-preview').click();
            await page.waitForFunction(() => require('./inkProject.js').InkProject.currentProject.browserPreview.published > 0);
            assert.equal((await app.evaluate(() => global.previewTestUrls)).length, 1);
            await page.getByRole('button', { name: 'Rewind', exact: true }).click();
            await frame.getByText('Enter', { exact: true }).waitFor();
            // The hidden Debug runtime remains on its own playthrough after Web reload.
            await page.getByRole('button', { name: 'Debug', exact: true }).click();
            await debug.getByText('Balance: 7.', { exact: true }).waitFor();
            await page.locator('.problems-close').click();
            if (process.env.INKY_TEST_ARTIFACTS) {
                await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true });
                await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'embedded-debug.png') });
            }
            await page.getByRole('button', { name: 'Preview', exact: true }).click();
            // A different template uses the same server but explicitly restarts the Web game.
            const template = path.join(root, 'Custom template');
            await fs.cp(path.join(sourceRoot, 'templates/classic'), template, { recursive: true });
            const templateIndex = path.join(template, 'index.html');
            await fs.writeFile(templateIndex, (await fs.readFile(templateIndex, 'utf8')).replace('</body>', '<p id="custom-template">Custom template</p></body>'));
            await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, template);
            await page.locator('#web-status summary').click();
            await page.locator('.web-template').click();
            await page.getByRole('button', { name: 'Use external folder...', exact: true }).click();
            await page.getByRole('button', { name: 'Use template', exact: true }).click();
            await frame.locator('#custom-template').waitFor();
            await frame.getByText('Enter', { exact: true }).waitFor();
            await page.locator('.preview-status').filter({ hasText: 'Template changed' }).waitFor();
            await frame.getByText('Enter', { exact: true }).click();
            await frame.getByText('Balance: 7.', { exact: true }).waitFor();
            await frame.locator('body').evaluate(() => { window.previewNonce = 123; });
            for (const width of [1300, 700, 350]) for (const theme of ['main', 'dark', 'contrast', 'focus']) {
                await (await app.browserWindow(page)).evaluate((window, {width, theme}) => {
                    window.setSize(width, 730); window.webContents.send('change-theme', theme);
                }, {width, theme});
                await page.waitForFunction(theme => theme === 'main' ? !document.querySelector('.window').matches('.dark,.contrast,.focus') :
                    document.querySelector('.window').classList.contains(theme), theme);
                assert.equal(await frame.locator('body').evaluate(() => window.previewNonce), 123, 'Theme/viewport changes must not reload Web runtime');
                await page.waitForFunction(() => {
                    const modes = document.querySelector('.preview-modes').getBoundingClientRect(), pane = document.querySelector('#preview-pane').getBoundingClientRect();
                    return Math.abs(modes.left - pane.left) < 1 && Math.abs(modes.width - pane.width) < 1;
                });
                // Measure one rendered frame; native resizing can run between protocol calls.
                const [modes, toolbar, pane] = await page.evaluate(() => ['.preview-modes', '#preview-toolbar', '#preview-pane'].map(selector => document.querySelector(selector).getBoundingClientRect().toJSON()));
                assert(Math.abs(modes.width - pane.width) < 1, 'Preview controls share the actual pane width');
                assert(modes.y >= toolbar.y && modes.y + modes.height <= toolbar.y + toolbar.height + 1);
                if (process.env.INKY_TEST_ARTIFACTS) await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, `embedded-web-${width}-${theme}.png`) });
            }
        } catch (error) {
            if (page && !page.isClosed() && process.env.INKY_TEST_ARTIFACTS) {
                await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true });
                await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'embedded-failure.png') });
                await fs.writeFile(path.join(process.env.INKY_TEST_ARTIFACTS, 'embedded-failure.html'), await page.content());
                await fs.writeFile(path.join(process.env.INKY_TEST_ARTIFACTS, 'embedded-failure-ipc.json'), JSON.stringify(await page.evaluate(() => window.previewTestIpc), null, 2));
            }
            throw error;
        } finally {
            if (page && !page.isClosed()) await page.evaluate(() => { require('./inkProject.js').InkProject.currentProject.hasUnsavedChanges = false; });
            if (app) await app.close();
            await fs.rm(root, { recursive: true, force: true });
        }
    });
});
