const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright-core');
const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));
const story = 'VAR coins = 0\nA lantern glows.\n* [Enter]\n  ~ coins = 7\n  Coins: {coins}.\n  -> END\n';

describe('accessible pane sizing in the real app', function() {
    this.timeout(60000);
    it('supports keyboard and captured pointer resize, retains Web state, and restores sizes after reopening', async function() {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-splitter-e2e-'));
        let app, page;
        const errors = [];
        const launch = async (reveal = true) => {
            const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
            app = await _electron.launch({
                executablePath: path.resolve(process.env.INKY_EXECUTABLE || process.env.ELECTRON_EXECUTABLE || require('electron')),
                args: [...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
                    ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []),
                    '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')],
                env, cwd: sourceRoot, chromiumSandbox: true
            });
            const initial = await app.firstWindow(); await initial.waitForFunction(() => document.querySelector('.cm-content'));
            await app.evaluate(({ dialog, shell }) => {
                dialog.showMessageBox = async () => ({ response: 0 }); shell.openExternal = async () => {};
            });
            const opened = app.waitForEvent('window');
            await app.evaluate(({ dialog, Menu }, filename) => {
                dialog.showOpenDialogSync = () => [filename];
                const item = Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'File')
                    .submenu.items.find(item => item.label === 'Open...');
                setImmediate(() => item.click());
            }, path.join(root, 'project', 'story.ink'));
            page = await opened; page.on('pageerror', error => errors.push(error.message));
            await page.locator('#editor .cm-content').waitFor({ state: 'attached' });
            await page.waitForFunction(() => require('./inkProject.js').InkProject.currentProject?.ready);
            const contentSize = await (await app.browserWindow(page)).evaluate(window => {
                window.setSize(1100, 760); window.focus(); return window.getContentSize();
            });
            await page.waitForFunction(([width, height]) => window.innerWidth === width && window.innerHeight === height, contentSize);
            if (reveal) await page.locator('.nav-toggle').click();
            await page.locator('.sidebar').waitFor({ state: 'visible' });
            await page.waitForFunction(() => !window.jQuery('.sidebar,.twopane,#main > .split').is(':animated'));
        };
        const aligned = () => page.waitForFunction(() => {
            const pane = document.querySelector('#preview-pane').getBoundingClientRect();
            const tools = document.querySelector('.preview-modes').getBoundingClientRect();
            return Math.abs(tools.left - pane.left) < 1 && Math.abs(tools.width - pane.width) < 1;
        }, null, { timeout: 2000 });
        const ratios = () => page.evaluate(() => {
            const main = document.querySelector('#main').getBoundingClientRect();
            const panes = document.querySelector('.twopane').getBoundingClientRect();
            const split = document.querySelector('.twopane > .split').getBoundingClientRect();
            return { sidebar: (panes.left - main.left) / main.width, editor: (split.left - panes.left) / panes.width };
        });
        try {
            await fs.mkdir(path.join(root, 'project'));
            await fs.writeFile(path.join(root, 'project', 'story.ink'), story); await launch();
            await aligned();
            await page.getByRole('button', { name: 'Preview', exact: true }).click();
            const frame = page.frameLocator('#web-preview iframe');
            await frame.getByText('Enter', { exact: true }).click();
            await frame.getByText('Coins: 7.', { exact: true }).waitFor();
            await frame.locator('body').evaluate(() => { window.splitterNonce = 123; });
            const separator = page.getByRole('separator', { name: 'Resize editor and preview', exact: true });
            await separator.focus(); await separator.press('ArrowRight');
            assert.equal(await separator.getAttribute('aria-valuenow'), '51');
            await aligned();
            const side = page.getByRole('separator', { name: 'Resize files and outline', exact: true });
            const handle = await side.boundingBox(), main = await page.locator('#main').boundingBox();
            await page.mouse.move(handle.x + handle.width / 2, handle.y + 100);
            await page.mouse.down(); await page.mouse.move(main.x + main.width * 0.25, handle.y + 100, { steps: 8 }); await page.mouse.up();
            const prefs = path.join(await app.evaluate(({ app }) => app.getPath('userData')), 'view-settings.json');
            await page.waitForFunction(prefs => {
                try { const layout = JSON.parse(require('fs').readFileSync(prefs, 'utf8')).paneLayout;
                    return Math.abs(layout.sidebar - 0.25) < 0.005 && Math.abs(layout.editor - 0.51) < 0.005;
                } catch { return false; }
            }, prefs);
            const [realPreferences, realRoot] = await Promise.all([fs.realpath(prefs), fs.realpath(root)]);
            assert(realPreferences.startsWith(realRoot + path.sep),
                `The test must use only its temporary profile: ${realPreferences} outside ${realRoot}`);
            let saved = JSON.parse(await fs.readFile(prefs, 'utf8')).paneLayout;
            await aligned();
            assert.equal(await frame.locator('body').evaluate(() => window.splitterNonce), 123);
            await page.locator('.knot-toggle').click(); await page.locator('#knot-stitch-wrapper').waitFor({state:'visible'});
            assert(await page.locator('.sidebar').isVisible());
            await aligned();
            await frame.getByText('Coins: 7.', { exact: true }).waitFor();
            await page.locator('.nav-toggle').click(); await side.waitFor({ state: 'visible' });
            await page.waitForFunction(() => {
                const main = document.querySelector('#main').getBoundingClientRect(), split = document.querySelector('#main > .split').getBoundingClientRect();
                return Math.abs((split.left - main.left) / main.width - 0.25) < 0.01;
            });
            await (await app.browserWindow(page)).evaluate(window => window.setSize(900, 730));
            await frame.getByText('Coins: 7.', { exact: true }).waitFor();
            assert.equal(await frame.locator('body').evaluate(() => window.splitterNonce), 123);
            await aligned();
            assert.deepEqual(JSON.parse(await fs.readFile(prefs, 'utf8')).paneLayout, saved);
            const editorBefore = await page.locator('#author-pane').boundingBox();
            await page.getByRole('button', { name: 'Collapse Files and Outline panel', exact: true }).click();
            await page.getByRole('button', { name: 'Collapse Debug and Preview panel', exact: true }).click();
            assert.equal(await side.isVisible(), false); assert.equal(await separator.isVisible(), false);
            assert.equal(await page.locator('#navigation-toolbar .nav-toggle').isVisible(), false);
            assert.equal(await page.locator('.preview-content').isVisible(), false);
            assert((await page.locator('#author-pane').boundingBox()).width > editorBefore.width);
            assert(Math.abs((await page.locator('.sidebar').boundingBox()).width - 36) < 1);
            assert(Math.abs((await page.locator('#preview-pane').boundingBox()).width - 36) < 1);
            assert.equal(await frame.locator('body').evaluate(() => window.splitterNonce), 123);
            await page.getByRole('button', { name: 'Expand Debug and Preview panel', exact: true }).click();
            await page.getByRole('button', { name: 'Expand Files and Outline panel', exact: true }).click();
            await frame.getByText('Coins: 7.', { exact: true }).waitFor();
            assert.equal(await frame.locator('body').evaluate(() => window.splitterNonce), 123);
            await aligned();
            await page.getByRole('button', { name: 'Collapse Files and Outline panel', exact: true }).click();
            await page.getByRole('button', { name: 'Collapse Debug and Preview panel', exact: true }).click();
            await page.waitForFunction(prefs => { const p = JSON.parse(require('fs').readFileSync(prefs, 'utf8')).paneLayout; return p.sidebarCollapsed && p.previewCollapsed; }, prefs);
            saved = JSON.parse(await fs.readFile(prefs, 'utf8')).paneLayout;
            if (process.env.INKY_TEST_ARTIFACTS) {
                await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true });
                await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'splitter-web-state.png') });
            }
            await app.close(); app = null; await launch(false);
            await page.getByRole('button', { name: 'Expand Files and Outline panel', exact: true }).waitFor();
            await page.getByRole('button', { name: 'Expand Debug and Preview panel', exact: true }).waitFor();
            await page.getByRole('button', { name: 'Expand Files and Outline panel', exact: true }).click();
            await page.getByRole('button', { name: 'Expand Debug and Preview panel', exact: true }).focus();
            await page.keyboard.press('Enter');
            try {
                await page.waitForFunction(saved => {
                    if (window.jQuery('.sidebar,.twopane,#main > .split').is(':animated')) return false;
                    const main = document.querySelector('#main').getBoundingClientRect(), panes = document.querySelector('.twopane').getBoundingClientRect();
                    const split = document.querySelector('.twopane > .split').getBoundingClientRect();
                    return Math.abs((panes.left - main.left) / main.width - saved.sidebar) < 0.01 &&
                        Math.abs((split.left - panes.left) / panes.width - saved.editor) < 0.01;
                }, saved);
            } catch (error) {
                error.message += '\nPane layout: ' + JSON.stringify({ saved, actual: await ratios() });
                throw error;
            }
            await aligned();
            const restored = await ratios(), diagnostic = JSON.stringify({ saved, actual: restored });
            assert(Math.abs(restored.sidebar - saved.sidebar) < 0.01, diagnostic);
            assert(Math.abs(restored.editor - saved.editor) < 0.01, diagnostic);
            assert.deepEqual(errors, []);
        } finally {
            if (app) await app.close(); await fs.rm(root, { recursive: true, force: true });
        }
    });
});
