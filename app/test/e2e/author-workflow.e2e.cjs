const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { Story } = require('inkjs');
const { _electron, chromium } = require('playwright-core');

const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));
const mainSource = '# title: Inky regression story\nINCLUDE chapter.ink\nVAR coins = 0\nA lantern glows.\n* [Enter]\n  ~ coins = 7\n  -> shop\n';
const chapterSource = '=== shop ===\nCoins: {coins}.\n+ [Count]\n  ~ coins += 1\n  -> shop\n* [Leave]\n  -> END\n';
const longChapter = chapterSource + '\n' + Array.from({ length: 200 }, (_, i) => '// line ' + i).join('\n');
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
let app, browser, page, web, context, root, projectDir;
let testStage, expectedReload;
const pageErrors = [];

async function menu(label) {
    const windowId = await (await app.browserWindow(page)).evaluate(window => window.id);
    return app.evaluate(({ Menu, BrowserWindow, app }, { label, windowId }) => {
        if (label === 'About') label = 'About ' + app.getName();
        function find(items) {
            for (const item of items) {
                if (item.label.replaceAll('&', '') === label) return item;
                if (item.submenu) { const found = find(item.submenu.items); if (found) return found; }
            }
        }
        const item = find(Menu.getApplicationMenu().items);
        if (!item) throw new Error('Missing menu item: ' + label);
        item.click(item, BrowserWindow.fromId(windowId));
    }, { label, windowId });
}

// Legacy fixtures predate the toolbar. Current UI presence is covered by the DOM contract tests.
async function webAction(selector, nativeLabel, nativeId) {
    if (await page.locator(selector).count()) {
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        await page.locator('#web-status summary').click();
        return page.locator(selector).click();
    }
    if (nativeId) return app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), nativeId);
    return menu(nativeLabel);
}

async function paintedText(target, text) {
    await target.waitForFunction(text => [...document.querySelectorAll('#player .innerText.active p, #story p')].some(element => {
        if (element.textContent.trim() !== text) return false;
        for (let node = element; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.99) return false;
        }
        return true;
    }), text);
}
const value = () => page.evaluate(() => require('./editorView.js').EditorView.getValue());
const show = file => page.evaluate(file => require('./inkProject.js').InkProject.currentProject.showInkFile(file), file);
const go = (row, column = 0) => page.evaluate(([row, column]) => require('./editorView.js').EditorView.gotoLine(row, column), [row, column]);
const setValue = text => page.evaluate(text => require('./editorView.js').EditorView.setValue(text), text);
const save = () => page.evaluate(() => new Promise(resolve => require('./inkProject.js').InkProject.currentProject.save(resolve)));

async function settledEditorViewport() {
    await page.evaluate(async () => {
        await document.fonts.ready;
        const { EditorView } = require('@codemirror/view');
        const view = EditorView.findFromDOM(document.querySelector('#editor .cm-editor'));
        await new Promise(resolve => view.requestMeasure({
            read: () => null,
            write: () => requestAnimationFrame(resolve)
        }));
        delete window.inkyTestViewport;
    });
    await page.waitForFunction(() => {
        const scroller = document.querySelector('#editor .cm-scroller');
        const key = [scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight].join(':');
        const previous = window.inkyTestViewport;
        const stable = previous?.key === key ? previous.stable + 1 : 0;
        window.inkyTestViewport = { key, stable };
        return scroller.scrollTop > 500 && stable >= 3;
    }, null, { timeout: 10000, polling: 'raf' });
    return page.evaluate(() => ({
        pos: require('./editorView.js').EditorView.getCurrentCursorPos(),
        scroll: document.querySelector('#editor .cm-scroller').scrollTop
    }));
}

async function cleanClose(window) {
    if (!window || window.isClosed()) return;
    await window.evaluate(() => {
        const project = require('./inkProject.js').InkProject.currentProject;
        if (project) project.hasUnsavedChanges = false;
    });
    const closed = window.waitForEvent('close');
    await (await app.browserWindow(window)).evaluate(window => window.close());
    await closed;
}

describe('packaged and development author workflows', function() {
    this.timeout(30000);
    before(async function() {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-e2e-'));
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
        const executablePath = path.resolve(process.env.INKY_EXECUTABLE || process.env.ELECTRON_EXECUTABLE || require('electron'));
        app = await _electron.launch({
            executablePath,
            args: [
                ...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
                ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []),
                '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')
            ],
            env, cwd: sourceRoot, chromiumSandbox: true
        });
        app.on('window', window => window.on('pageerror', error => pageErrors.push(error.message)));
        const initial = await app.firstWindow();
        await initial.waitForFunction(() => document.querySelector('.cm-content'));
        browser = await chromium.launch({
            ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
            headless: true, chromiumSandbox: true
        });
        await app.evaluate(({ dialog, shell }) => {
            global.inkyTestPicker = { canceled: true };
            global.inkyTestUrls = [];
            dialog.showOpenDialog = async () => global.inkyTestPicker;
            dialog.showSaveDialog = async () => global.inkyTestPicker;
            dialog.showMessageBox = async () => ({ response: 0 });
            shell.openExternal = async url => {
                global.inkyTestUrls.push(url);
                if (url.startsWith('http://127.0.0.1')) global.inkyTestResolvePreview?.(url);
            };
        });
    });

    beforeEach(async function() {
        pageErrors.length = 0;
        testStage = 'opening project'; expectedReload = null;
        await app.evaluate(() => {
            global.inkyTestPreviewUrl = new Promise(resolve => { global.inkyTestResolvePreview = resolve; });
        });
        projectDir = await fs.mkdtemp(path.join(root, 'story-'));
        await fs.writeFile(path.join(projectDir, 'story.ink'), mainSource);
        await fs.writeFile(path.join(projectDir, 'chapter.ink'), longChapter);
        const opened = app.waitForEvent('window');
        await app.evaluate(({ dialog, Menu }, filename) => {
            dialog.showOpenDialogSync = () => [filename];
            const item = Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'File')
                .submenu.items.find(item => item.label === 'Open...');
            // Dispatch like a native menu event, after this CDP evaluation has returned.
            setImmediate(() => item.click());
        }, path.join(projectDir, 'story.ink'));
        page = await opened;
        page.setDefaultTimeout(10000);
        // Renderer imports construct views; do not initialize them before the HTML parser.
        await page.locator('#editor .cm-content').waitFor({ state: 'attached' });
        await page.waitForFunction(filename => {
            const project = require('./inkProject.js').InkProject.currentProject;
            return project?.ready && project.mainInk.absolutePath() === filename && project.files.length === 2 &&
                project.files.every(file => !file.isLoading);
        }, path.join(projectDir, 'story.ink'));
        await (await app.browserWindow(page)).evaluate(window => window.focus());
        await paintedText(page, 'A lantern glows.');
        if (await page.locator('#compile-status').count()) {
            await page.waitForFunction(() => document.querySelector('#compile-status').textContent === 'Ready');
        }
        context = await browser.newContext(); web = await context.newPage();
        testStage = 'project ready';
    });

    afterEach(async function() {
        if (this.currentTest.state === 'failed' && process.env.INKY_TEST_ARTIFACTS && page && !page.isClosed()) {
            await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true });
            await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS,
                this.currentTest.title.replace(/[^a-z0-9]+/gi, '-') + '.png'), fullPage: true });
            const details = await page.evaluate(() => {
                const project = require('./inkProject.js').InkProject.currentProject;
                return { sourceEditorDOM: document.querySelector('#editor')?.outerHTML?.slice(0, 1000), status: document.querySelector('#author-status')?.textContent,
                    position: require('./editorView.js').EditorView.getCurrentCursorPos(),
                    scroll: document.querySelector('#editor .cm-scroller')?.scrollTop,
                    documentFocused: document.hasFocus(), compileStatus: document.querySelector('#compile-status')?.textContent,
                    player: document.querySelector('#player .innerText.active')?.textContent,
                    files: project?.files.map(file => ({ path: file.relativePath(), loading: file.isLoading,
                        dirty: file.hasUnsavedChanges, conflict: file.externalConflict, text: file.getValue().slice(0, 1000) })) };
            }).catch(error => ({ error: error.message }));
            details.stage = testStage; details.expectedReload = expectedReload;
            details.actualReload = expectedReload ? { pos: details.position, scroll: details.scroll } : null;
            details.nativeFocused = await (await app.browserWindow(page)).evaluate(window => window.isFocused()).catch(() => null);
            await fs.writeFile(path.join(process.env.INKY_TEST_ARTIFACTS,
                this.currentTest.title.replace(/[^a-z0-9]+/gi, '-') + '.json'), JSON.stringify(details, null, 2));
        }
        if (context) await context.close();
        await cleanClose(page); page = null;
        assert.deepEqual(pageErrors, [], 'Renderer exceptions');
    });

    after(async function() {
        if (browser) await browser.close();
        if (app) {
            for (const window of app.windows()) await window.evaluate(() => {
                const project = require('./inkProject.js').InkProject.currentProject;
                if (project) project.hasUnsavedChanges = false;
            }).catch(() => {});
            await app.close();
        }
        if (root) await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });

    it('compiles unsaved edits and includes without changing the source on disk', async function() {
        await go(4, 'A lantern glows.'.length);
        await page.keyboard.type(' Violet.');
        await paintedText(page, 'A lantern glows. Violet.');
        assert.equal(await fs.readFile(path.join(projectDir, 'story.ink'), 'utf8'), mainSource);
        await page.locator('#player .innerText.active p.choice a').filter({ hasText: 'Enter' }).click();
        await paintedText(page, 'Coins: 7.');
    });

    it('preserves independent file selections, undo/redo and folds', async function() {
        await go(4, 16); await page.keyboard.type(' Revised.');
        const cursor = await page.evaluate(() => require('./editorView.js').EditorView.getCurrentCursorPos());
        await show('chapter.ink'); await go(2, 15); await page.keyboard.type(' Changed.');
        await page.keyboard.press(modifier + '+z'); assert.equal(await value(), longChapter);
        await show('story.ink');
        assert.deepEqual(await page.evaluate(() => require('./editorView.js').EditorView.getCurrentCursorPos()), cursor);
        await page.keyboard.press(modifier + '+z'); assert.equal(await value(), mainSource);
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y');
        assert((await value()).includes('Revised.'));
        await page.keyboard.press(modifier + '+z');
        await page.locator('#editor .ink_include.ink_filepath').click({ modifiers: ['Alt'] });
        assert.equal(await value(), longChapter);
        await go(1); await page.locator('#editor .cm-foldGutter .cm-gutterElement').filter({ hasText: '⌄' }).first().click();
        assert.equal(await page.locator('#editor .cm-foldPlaceholder').count(), 1);
        await show('story.ink'); await show('chapter.ink');
        assert.equal(await page.locator('#editor .cm-foldPlaceholder').count(), 1);
    });

    it('keeps comments, multicursor, search/replace and Go to Anything keyboard workflows', async function() {
        await show('chapter.ink'); await go(2);
        await page.keyboard.press('Control+Alt+ArrowDown'); await page.keyboard.type('X');
        assert((await value()).includes('XCoins')); assert((await value()).includes('X+ [Count]'));
        await setValue(longChapter); await go(2); await page.keyboard.press(modifier + '+/');
        assert((await value()).includes('//Coins:') || (await value()).includes('// Coins:'));
        await page.keyboard.press(modifier + '+z');
        await page.keyboard.press(modifier + '+f');
        await page.locator('.cm-search input[name=search]').fill('Coins');
        await page.locator('.cm-search input[name=replace]').fill('Balance');
        await page.locator('.cm-search button[name=replaceAll]').click();
        assert((await value()).includes('Balance'));
        await page.keyboard.press('Escape');
        await page.evaluate(() => require('./editorView.js').EditorView.focus());
        await page.keyboard.press(modifier + '+p');
        await page.locator('#goto-anything input').waitFor({ state: 'visible' });
        await page.keyboard.press('Escape');
    });

    it('offers Ink completion and real diagnostics while retaining the disable preference', async function() {
        await setValue(mainSource + '\n-> sh'); await go(9, 5);
        await page.keyboard.press('Control+Space');
        await page.locator('.cm-tooltip-autocomplete li').filter({ hasText: 'shop' }).first().click();
        assert((await value()).endsWith('-> shop'));
        await page.evaluate(() => require('./editorView.js').EditorView.setAutoCompleteDisabled(true));
        await setValue(mainSource + '\n-> sh'); await go(9, 5);
        await page.keyboard.press('Control+Space');
        await page.locator('.cm-tooltip-autocomplete li').filter({ hasText: 'shop' }).first().waitFor({ timeout: 2000 });
        await page.keyboard.press('Escape');
        await setValue(mainSource + '\n-> missing_target\n');
        await page.locator('#editor .cm-lint-marker-error').waitFor();
        await setValue(mainSource); await page.waitForFunction(() => !document.querySelector('#editor .cm-lint-marker-error'));
        await page.evaluate(() => require('./editorView.js').EditorView.setAutoCompleteDisabled(false));
        if (await page.locator('.problems-toggle').count()) {
            await setValue(mainSource.replace('A lantern', 'TODO Write another ending\nA lantern'));
            const finding = page.locator('#problem-results button').filter({ hasText: 'ending' });
            await page.waitForFunction(() => [...document.querySelectorAll('#problem-results button')].some(button => button.textContent.includes('ending')));
            if (await page.locator('.problems-toggle').getAttribute('aria-expanded') === 'false') await page.locator('.problems-toggle').click();
            await page.locator('#problem-search').fill('ending'); await finding.click();
            assert.equal((await page.evaluate(() => require('./editorView.js').EditorView.getCurrentCursorPos())).row, 3);
            await page.locator('#problem-search').focus(); await page.keyboard.press('Escape');
            assert.equal(await page.locator('#problems-panel').isVisible(), false);
            assert.equal(await page.locator('.problems-toggle').evaluate(element => document.activeElement === element), true);
            await setValue(mainSource);
        }
    });

    it('keeps completion menus contextual in diverts, expressions, prose and comments', async function() {
        const suggestions = async tail => {
            const source = mainSource + '\n' + tail;
            await setValue(source); await go(source.split('\n').length, tail.length);
            await page.keyboard.press('Control+Space');
            await page.locator('.cm-tooltip-autocomplete').waitFor({ timeout: 2000 });
            const names = await page.locator('.cm-tooltip-autocomplete .cm-completionLabel').allTextContents();
            await page.keyboard.press('Escape');
            return names;
        };
        const targets = await suggestions('-> ');
        assert(targets.includes('shop')); assert(targets.includes('END'));
        for (const wrong of ['coins', 'VAR', 'LIST_COUNT']) assert(!targets.includes(wrong), wrong);
        const expressions = await suggestions('~ ');
        assert(expressions.includes('coins')); assert(expressions.includes('RANDOM'));
        assert(!expressions.includes('INCLUDE')); assert(!expressions.includes('lantern'));
        const prose = await suggestions('lan');
        assert(prose.includes('lantern')); assert(!prose.includes('VAR'));
        await setValue(mainSource + '\n// coins'); await go(mainSource.split('\n').length + 1, 8);
        await page.keyboard.press('Control+Space');
        assert.equal(await page.locator('.cm-tooltip-autocomplete').count(), 0);
        await setValue(mainSource);
    });

    it('reloads external changes, retains cursor/scroll/preferences and clears undo', async function() {
        testStage = 'positioning chapter and applying editor preference';
        await show('chapter.ink'); await go(180, 3);
        await page.evaluate(() => require('./editorView.js').EditorView.setAutoCompleteDisabled(true));
        testStage = 'measuring stable pre-reload viewport';
        const saved = expectedReload = await settledEditorViewport();
        testStage = 'waiting for external source reload';
        await page.evaluate(() => {
            window.reloadedPlayReady = false;
            require('electron').ipcRenderer.once('play-requires-input', () => { window.reloadedPlayReady = true; });
        });
        await fs.writeFile(path.join(projectDir, 'chapter.ink'), longChapter.replace('Coins:', 'Balance:'));
        await page.waitForFunction(() => require('./editorView.js').EditorView.getValue().includes('Balance:'));
        testStage = 'checking restored cursor and scroll';
        await page.waitForFunction(pos => {
            const actual = require('./editorView.js').EditorView.getCurrentCursorPos();
            return actual.row === pos.row && actual.column === pos.column;
        }, saved.pos);
        await page.waitForFunction(scroll => Math.abs(document.querySelector('#editor .cm-scroller').scrollTop - scroll) < 50, saved.scroll);
        testStage = 'checking reload undo and autocomplete preference';
        const reloaded = await value(); await page.keyboard.press(modifier + '+z'); assert.equal(await value(), reloaded);
        await go(2, 'Balance: {co'.length);
        await page.keyboard.press('Control+Space');
        await page.locator('.cm-tooltip-autocomplete').waitFor({ timeout: 2000 });
        await page.keyboard.press('Escape');
        testStage = 'waiting for recompiled play prompt';
        await page.waitForFunction(() => window.reloadedPlayReady);
        testStage = 'playing reloaded story';
        await page.locator('#player .innerText.active p.choice a').filter({ hasText: 'Enter' }).click();
        await paintedText(page, 'Balance: 7.');
        await page.evaluate(() => require('./editorView.js').EditorView.setAutoCompleteDisabled(false));
    });

    it('evaluates watch expressions, replaces both selections, blocks multiline input and removes cleanly', async function() {
        await menu('Add watch expression...');
        await page.locator('.expressionEditor .cm-content').waitFor(); await page.keyboard.type('coins');
        await page.waitForFunction(() => require('./expressionWatchView.js').ExpressionWatchView.getExpression(0) === 'coins is {coins}');
        await page.waitForFunction(() => document.querySelector('#player .evaluationResult')?.textContent.includes('coins is 0'));
        for (const key of ['Enter', 'Shift+Enter', modifier + '+Enter']) await page.keyboard.press(key);
        assert.equal(await page.evaluate(() => require('./expressionWatchView.js').ExpressionWatchView.getExpression(0)), 'coins is {coins}');
        await app.evaluate(async ({ clipboard }) => { await clipboard.writeText('a\nb'); });
        await page.keyboard.press(modifier + '+a'); await page.keyboard.press(modifier + '+v');
        await page.waitForFunction(() => require('./expressionWatchView.js').ExpressionWatchView.getExpression(0) === 'a b');
        await page.locator('.expressionWatch .removeButton').click();
        assert.equal(await page.locator('.expressionEditor').count(), 0);
    });

    it('opens About using native menus and switches all themes without renderer errors', async function() {
        testStage = 'opening About';
        const opened = app.waitForEvent('window'); await menu('About'); const about = await opened;
        about.setDefaultTimeout(10000);
        await about.waitForFunction(() => document.querySelector('#version-inkjs')?.innerText === 'inkjs version: 2.4.0');
        assert.equal(await app.evaluate(({app}) => app.getName()), 'Inkelos');
        assert.equal(await (await app.browserWindow(about)).evaluate(window => window.getTitle()), 'About Inkelos');
        assert.equal(await about.locator('h1').innerText(), 'Inkelos');
        assert.match(await about.locator('#version-inky').innerText(), /^Inkelos version:/);
        assert.match(await about.locator('body').innerText(), /Based on Inky by inkle/);
        assert(await about.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'The branded About screen must fit its native window');
        testStage = 'closing About and restoring native project focus';
        const closed = about.waitForEvent('close');
        await (await app.browserWindow(about)).evaluate(window => window.close());
        await closed;
        await (await app.browserWindow(page)).evaluate(window => window.focus());
        await page.waitForFunction(() => document.hasFocus());
        const debugSession = await page.evaluate(() => window.jQuery('#player .innerText.active').data('sessionId'));
        for (const theme of ['dark', 'contrast', 'focus', 'main']) {
            testStage = 'checking theme: ' + theme;
            await (await app.browserWindow(page)).evaluate((window, theme) => window.webContents.send('change-theme', theme), theme);
            await page.waitForFunction(theme => theme === 'main' ?
                !['dark', 'contrast', 'focus'].some(name => document.querySelector('.window').classList.contains(name)) :
                document.querySelector('.window').classList.contains(theme), theme);
            assert.notEqual(await page.locator('#editor').evaluate(element => getComputedStyle(element).color), 'rgba(0, 0, 0, 0)');
        }
        testStage = 'playing after About and theme changes';
        await page.locator('#player .innerText.active p.choice a').filter({ hasText: 'Enter' }).click();
        await paintedText(page, 'Coins: 7.');
        assert.equal(await page.evaluate(() => window.jQuery('#player .innerText.active').data('sessionId')), debugSession, 'Theme changes must not restart the compiler or playthrough');
        testStage = 'stepping back and restarting';
        await page.locator('.button.step-back').click();
        await page.locator('#player .innerText.active p.choice a').filter({ hasText: 'Enter' }).waitFor();
        await page.locator('.button.rewind').click(); await paintedText(page, 'A lantern glows.');
    });

    it('offers the bundled Dimm City template in the global library and exports its playable preview', async function() {
        await save();
        await webAction('.web-template', null, 'web-template');
        const chooser = page.locator('#web-template-chooser');
        await chooser.waitFor({ state: 'visible' });
        assert.equal(await chooser.locator('select').inputValue(), '', 'Classic stays the default');
        const template = await chooser.locator('option').filter({ hasText: 'dimm-city — Library' }).getAttribute('value');
        assert.ok(template, 'Bundled template is installed without an import');
        for (const asset of ['index.html', 'player.js', 'cover.png', 'fonts/lixdu.woff', 'fonts/lixdu-LICENSE.txt']) {
            assert.deepEqual(await fs.readFile(path.join(template, asset)),
                await fs.readFile(path.join(sourceRoot, 'templates/dimm-city', asset)), asset);
        }
        await chooser.locator('select').selectOption(template);
        await chooser.getByRole('button', { name: 'Use template', exact: true }).click();
        await chooser.waitFor({ state: 'hidden' });
        assert.equal(JSON.parse(await fs.readFile(path.join(projectDir, 'story.settings.json'), 'utf8')).webExport.template, template);
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        const preview = page.frameLocator('iframe[title="Web game preview"]');
        await preview.getByRole('button', { name: 'Begin story', exact: true }).click();
        await preview.getByText('A lantern glows.', { exact: true }).waitFor();
        await preview.getByRole('button', { name: 'Continue', exact: true }).click();
        await preview.getByRole('button', { name: 'Enter', exact: true }).click();
        await preview.getByText('Coins: 7.', { exact: true }).waitFor();
        await show('chapter.ink'); await setValue(longChapter.replace('Coins:', 'Balance:')); await save();
        await preview.getByText('Balance: 7.', { exact: true }).waitFor();
        const output = path.join(projectDir, 'web'); await fs.mkdir(output);
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
        await webAction('.web-export', 'Export for web...');
        await page.waitForFunction(directory => require('fs').existsSync(directory + '/index.html'), output);
        await web.goto(pathToFileURL(path.join(output, 'index.html')).href);
        await web.getByRole('button', { name: 'Begin story', exact: true }).click();
        await web.getByText('A lantern glows.', { exact: true }).waitFor();
        assert.equal(await web.locator('#sound-toggle').isVisible(), false);
        assert.equal(await web.locator('#appearance').inputValue(), 'system');
        await web.locator('#appearance').selectOption('dark');
        assert.equal(await web.locator('html').getAttribute('data-appearance'), 'dark');
        await web.locator('#appearance').selectOption('light');
        await web.getByRole('button', { name: 'Continue', exact: true }).click();
        await web.getByRole('button', { name: 'Enter', exact: true }).click();
        await web.getByText('Balance: 7.', { exact: true }).waitFor();
        await web.getByRole('button', { name: 'Continue', exact: true }).click();
        await web.getByRole('button', { name: 'Leave', exact: true }).click();
        await web.locator('#ending-panel').waitFor({ state: 'visible' });
        for (const asset of ['cover.png', 'fonts/tomorrow-400.ttf', 'inkjs-LICENSE.md']) {
            assert.deepEqual(await fs.readFile(path.join(output, asset)), await fs.readFile(path.join(template, asset)), asset);
        }
    });

    it('stores chosen story and knot images in Ink and renders them in preview and export', async function() {
        const background = path.join(root, 'picked-background.png'), illustration = path.join(root, 'picked-content.png');
        await fs.copyFile(path.join(sourceRoot, 'templates/dimm-city/cover.png'), background);
        await fs.copyFile(path.join(sourceRoot, 'resources/inkelos.png'), illustration);
        await webAction('.web-template', null, 'web-template');
        const chooser = page.locator('#web-template-chooser');
        await chooser.waitFor({ state: 'visible' });
        const template = await chooser.locator('option').filter({ hasText: 'dimm-city — Library' }).getAttribute('value');
        await chooser.locator('select').selectOption(template);
        await chooser.getByRole('button', { name: 'Use template', exact: true }).click();
        await chooser.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Visual', exact: true }).click();
        const edit = async id => {
            const back = page.getByRole('button', { name: 'Back to map', exact: true });
            if (await back.isVisible()) await back.click();
            await page.locator('.svelte-flow__node[data-id="' + id + '"]').getByRole('button', { name: /^Edit / }).click();
        };
        const pick = async (section, file) => {
            await app.evaluate((_, file) => { global.inkyTestPicker = { canceled: false, filePaths: [file] }; }, file);
            const group = page.getByRole('region', { name: section, exact: true });
            if (section !== 'Story background' && !await group.locator('details').evaluate(element => element.open)) await group.locator('summary').click();
            await group.getByRole('button', { name: 'Choose image…', exact: true }).click();
        };
        await page.locator('#story-settings').click();
        await pick('Story background', background);
        await page.waitForFunction(() => require('./inkProject').InkProject.currentProject.mainInk.getValue().includes('# background: media/picked-background.png'));
        await page.getByRole('button', { name: '← Back to editor', exact: true }).click();
        await edit('chapter.ink#shop');
        await pick('Content image', illustration);
        const alt = page.getByRole('textbox', { name: 'Image alternative text', exact: true });
        await alt.fill('A moon behind two glowing eyes.'); await alt.blur();
        const caption = page.getByRole('textbox', { name: 'Image caption', exact: true });
        await caption.fill('The night watches.'); await caption.blur();
        await save();
        assert((await fs.readFile(path.join(projectDir, 'chapter.ink'), 'utf8')).includes('# IMAGE: media/picked-content.png'));
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        const preview = page.frameLocator('iframe[title="Web game preview"]');
        await preview.locator('.world-art[style*="picked-background.png"]').waitFor({ state: 'attached' });
        await preview.getByRole('button', { name: 'Begin story', exact: true }).click();
        assert.match(await preview.locator('.world-art').evaluate(element => getComputedStyle(element).backgroundImage), /media\/picked-background\.png/);
        await preview.getByRole('button', { name: 'Continue', exact: true }).click();
        await preview.getByRole('button', { name: 'Enter', exact: true }).click();
        await preview.getByText('Coins: 7.', { exact: true }).waitFor();
        assert.equal(await preview.locator('#scene-image').getAttribute('alt'), 'A moon behind two glowing eyes.');
        await preview.locator('#scene-image').evaluate(image => image.decode());
        assert.equal(await preview.locator('#scene-description').textContent(), 'The night watches.');
        // Source edits use the same image contract and retain the current turn.
        await setValue((await value()).replace('media/picked-content.png', 'media/picked-background.png')); await save();
        await page.waitForFunction(() => require('./inkProject').InkProject.currentProject.browserPreview !== null);
        await preview.locator('#scene-image[src*="picked-background.png"]').waitFor();
        await preview.getByText('Coins: 7.', { exact: true }).waitFor();
        const output = path.join(projectDir, 'web'); await fs.mkdir(output);
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
        await webAction('.web-export', 'Export for web...');
        await page.waitForFunction(directory => require('fs').existsSync(directory + '/index.html'), output);
        assert.deepEqual((await fs.readdir(path.join(output, 'media'))).sort(), ['picked-background.png', 'picked-content.png'], 'The default media glob copies every matching file');
        await web.goto(pathToFileURL(path.join(output, 'index.html')).href);
        await web.getByRole('button', { name: 'Begin story', exact: true }).click();
        await web.getByRole('button', { name: 'Continue', exact: true }).click();
        await web.getByRole('button', { name: 'Enter', exact: true }).click();
        await web.locator('#scene-image').evaluate(image => image.decode());
        assert.equal(await web.locator('#scene-image').getAttribute('alt'), 'A moon behind two glowing eyes.');
        await web.locator('#save').click();
        await web.getByRole('button', { name: 'Continue', exact: true }).click();
        await web.getByRole('button', { name: 'Count', exact: true }).click();
        await web.getByText('Coins: 8.', { exact: true }).waitFor();
        await web.locator('#load').click();
        await web.getByText('Coins: 7.', { exact: true }).waitFor();
        await web.locator('#scene-image').evaluate(image => image.decode());
        await web.locator('#transcript-open').click();
        await web.locator('#transcript-lines img').first().evaluate(image => image.decode());
        await web.locator('#transcript-close').click();
        await web.setViewportSize({ width: 390, height: 844 });
        assert.equal(await web.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.INKY_TEST_ARTIFACTS) {
            await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true });
            await web.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'story-images-phone.png'), fullPage: true });
            await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'story-images-app.png') });
        }
    });

    it('manages story voices and characters across files, with source round trips and independent overrides', async function() {
        await setValue('# title: Voice editor\nINCLUDE chapter.ink\nVAR coins = 0\n-> clinic\n=== clinic ===\nA lantern glows.\nDid you bring the supplies?\nThe courier nods.\n-> END\n');
        await show('chapter.ink');
        await page.locator('#story-settings').click();
        assert.equal(await page.getByRole('button', { name: 'Source', exact: true }).getAttribute('aria-pressed'), 'false');
        await page.locator('.manage-voices summary').click();
        for (const id of ['samantha', 'sadie', 'grete', 'unused']) {
            await page.getByRole('button', { name: '+ Add voice…', exact: true }).click();
            await page.getByRole('textbox', { name: 'Voice ID', exact: true }).fill(id);
            await page.getByRole('button', { name: 'Add voice', exact: true }).click();
        }
        await page.getByRole('combobox', { name: 'Default narrator voice', exact: true }).selectOption('samantha');
        await page.getByRole('button', { name: '+ Add character…', exact: true }).click();
        await page.getByRole('textbox', { name: 'Character name', exact: true }).fill('Medic');
        await page.getByRole('button', { name: 'Add character', exact: true }).click();
        await page.getByRole('combobox', { name: 'Voice for Medic', exact: true }).selectOption('sadie');
        const main = await page.evaluate(() => require('./inkProject').InkProject.currentProject.mainInk.getValue());
        assert(main.includes('# voice: samantha')); assert(main.includes('voice_option: unused')); assert(main.includes('"Medic","sadie"'));
        assert(!(await value()).includes('character_voice'), 'Settings must write the main file, not the active include');
        await page.getByRole('button', { name: '← Back to editor', exact: true }).click();
        assert(await page.locator('#editor .cm-content').isVisible());
        assert.equal(await page.getByRole('button', { name: 'Source', exact: true }).getAttribute('aria-pressed'), 'true');
        await show('story.ink'); await page.getByRole('button', { name: 'Visual', exact: true }).click();
        const edit = async () => {
            const back = page.getByRole('button', { name: 'Back to map', exact: true });
            if (await back.isVisible()) await back.click();
            await page.locator('.svelte-flow__node[data-id="story.ink#clinic"]').getByRole('button', { name: /^Edit / }).click();
        };
        const defaults = page.getByRole('region', { name: 'Narration defaults', exact: true });
        const paragraph = page.getByRole('region', { name: 'Paragraph narration', exact: true });
        const chooseLine = number => page.evaluate(number => {
            const { EditorView } = require('@codemirror/view');
            const view = EditorView.findFromDOM(document.querySelector('.text-content-editor .cm-editor'));
            view.dispatch({ selection: { anchor: view.state.doc.line(number).from }, effects: EditorView.scrollIntoView(view.state.doc.line(number).from) }); view.focus();
        }, number);
        const voice = paragraph.getByRole('combobox', { name: 'Paragraph voice', exact: true });
        const character = paragraph.getByRole('combobox', { name: 'Paragraph character', exact: true });
        await edit(); await chooseLine(2); await character.selectOption('Medic');
        assert.equal(await voice.inputValue(), ''); assert.match(await paragraph.locator('.narration-hint').textContent(), /Character: Medic.*sadie/);
        const ids = await page.evaluate(() => {
            const project = require('./inkProject').InkProject.currentProject;
            return require('./storyMapModel').buildStoryMap([project.mainInk, ...project.files.filter(f => f !== project.mainInk)]).nodes.find(n => n.path === 'clinic').textBlocks[0].paragraphs.map(p => p.id);
        });
        assert.equal(new Set(ids).size, 3);
        await voice.selectOption('sadie'); await voice.selectOption('');
        assert.equal(await character.inputValue(), 'Medic', 'Resetting voice must retain the selected character');
        await page.getByRole('textbox', { name: 'Text content', exact: true }).focus(); await page.keyboard.press(modifier + '+z');
        await page.waitForFunction(() => document.querySelector('.paragraph-controls select[aria-label="Paragraph voice"]').value === 'sadie');
        await defaults.locator('summary').click(); await defaults.getByRole('combobox', { name: 'Default voice', exact: true }).selectOption('grete');
        await chooseLine(3); assert.match(await voice.locator('option:checked').textContent(), /grete/);
        await chooseLine(2); assert.equal(await voice.inputValue(), 'sadie');
        await defaults.getByRole('combobox', { name: 'Default voice', exact: true }).selectOption('');
        await page.getByRole('button', { name: 'Source', exact: true }).click();
        const source = await value(), from = source.indexOf('voice: sadie') + 7;
        assert(from > 6); await page.evaluate(from => {
            const { EditorView } = require('@codemirror/view'), view = EditorView.findFromDOM(document.querySelector('#editor .cm-editor'));
            view.dispatch({ selection: { anchor: from, head: from + 5 }, effects: EditorView.scrollIntoView(from) }); view.focus();
        }, from);
        await page.keyboard.type('grete');
        await page.getByRole('button', { name: 'Visual', exact: true }).click(); await edit(); await chooseLine(2);
        assert.equal(await voice.inputValue(), 'grete');
        await page.locator('#story-settings').click();
        await page.getByRole('combobox', { name: 'Voice for Medic', exact: true }).selectOption('grete');
        await page.getByRole('button', { name: '← Back to editor', exact: true }).click();
        if (!await defaults.locator('details').evaluate(el => el.open)) await defaults.locator('summary').click();
        await defaults.getByRole('combobox', { name: 'Default character', exact: true }).selectOption('Medic');
        await chooseLine(1); assert.match(await paragraph.locator('.narration-hint').textContent(), /Character: Medic.*grete/);
        await chooseLine(2); assert.equal(await voice.inputValue(), 'grete');
        for (const id of ids) assert((await value()).includes('# id: ' + id));
        await page.getByRole('button', { name: 'Back to map', exact: true }).click();
        await page.locator('.svelte-flow__node[data-id="chapter.ink#shop"]').getByRole('button', { name: /^Edit / }).click();
        await defaults.locator('summary').click();
        await defaults.getByRole('combobox', { name: 'Default character', exact: true }).selectOption('Medic');
        await chooseLine(1);
        assert.match(await paragraph.locator('.narration-hint').textContent(), /Character: Medic.*grete/);
        await page.locator('#story-settings').click();
        await page.getByRole('combobox', { name: 'Voice for Medic', exact: true }).selectOption('samantha');
        await page.getByRole('button', { name: '← Back to editor', exact: true }).click();
        assert.match(await paragraph.locator('.narration-hint').textContent(), /Character: Medic.*samantha/, 'A main-file mapping edit must refresh the unchanged include currently being edited');
        await save();
        const jsonTarget = path.join(projectDir, 'voices.json');
        await app.evaluate((_, file) => { global.inkyTestPicker = { canceled: false, filePath: file }; }, jsonTarget);
        await menu('Export to JSON...'); await page.waitForFunction(file => require('fs').existsSync(file), jsonTarget);
        const story = new Story(JSON.parse(await fs.readFile(jsonTarget, 'utf8'))), contract = require(path.join(sourceRoot, 'templates/dimm-city/contract'));
        while (story.canContinue) { story.Continue(); const line = contract.readLine(story); if (line.text.includes('Did you bring')) { assert.equal(line.voice, 'grete'); assert.equal(line.speaker, 'Medic'); } }
        if (process.env.INKY_TEST_ARTIFACTS) await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'paragraph-voices.png') });
    });

    it('toggles story media in project settings without changing other export patterns', async function() {
        await fs.mkdir(path.join(projectDir, 'media')); await fs.mkdir(path.join(projectDir, 'audio'));
        await fs.writeFile(path.join(projectDir, 'media/picture.txt'), 'picture');
        await fs.writeFile(path.join(projectDir, 'audio/clip.txt'), 'audio');
        const filename = path.join(projectDir, 'story.settings.json');
        await fs.writeFile(filename, JSON.stringify({ custom: 42, webExport: { includeTemplate: false, include: ['media/**', 'audio/**'], custom: 'keep' } }));
        await page.evaluate(main => require('electron').ipcRenderer.send('project-settings-needs-reload', main), path.join(projectDir, 'story.ink'));
        await page.locator('#story-settings').click();
        const toggle = page.getByRole('checkbox', { name: 'Include story media', exact: false });
        assert(await toggle.isChecked()); await toggle.uncheck();
        await page.waitForFunction(file => JSON.parse(require('fs').readFileSync(file)).webExport.include.join() === 'audio/**', filename);
        await page.evaluate(main => require('electron').ipcRenderer.send('project-settings-needs-reload', main), path.join(projectDir, 'story.ink'));
        assert.equal(await toggle.isChecked(), false);
        const output = path.join(projectDir, 'site'); await fs.mkdir(path.join(output, 'media'), { recursive: true });
        await fs.writeFile(path.join(output, 'media/keep.txt'), 'keep');
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
        await menu('Export for web...');
        await page.waitForFunction(folder => require('fs').existsSync(folder + '/story.js'), output);
        assert.deepEqual(await fs.readdir(path.join(output, 'media')), ['keep.txt']);
        assert.equal(await fs.readFile(path.join(output, 'audio/clip.txt'), 'utf8'), 'audio');
        assert.equal(await fs.stat(path.join(output, 'index.html')).then(() => true, () => false), false);
        await toggle.check();
        await page.waitForFunction(file => JSON.parse(require('fs').readFileSync(file)).webExport.include.includes('media/**'), filename);
        const saved = JSON.parse(await fs.readFile(filename, 'utf8'));
        assert.equal(saved.custom, 42); assert.equal(saved.webExport.custom, 'keep'); assert.equal(saved.webExport.includeTemplate, false);
        assert(saved.webExport.include.includes('audio/**'));
        await menu('Export for web...');
        await page.waitForFunction(folder => require('fs').existsSync(folder + '/media/picture.txt'), output);
        assert.equal(await fs.readFile(path.join(output, 'media/keep.txt'), 'utf8'), 'keep');
    });

    it('uses saved template setting and globs to export site data without requiring a template', async function() {
        await fs.mkdir(path.join(projectDir, 'media'));
        await fs.writeFile(path.join(projectDir, 'media/public.txt'), 'copied as-is');
        const settings = path.join(projectDir, 'story.settings.json');
        await fs.writeFile(settings, JSON.stringify({ extra: 42, webExport: { template: '/unavailable-template', includeTemplate: false, include: ['media/**'] } }));
        await page.evaluate(filename => require('electron').ipcRenderer.send('project-settings-needs-reload', filename), path.join(projectDir, 'story.ink'));
        await page.waitForFunction(() => document.querySelector('.web-template').textContent.includes('unavailable-template'));
        const output = path.join(projectDir, 'site'); await fs.mkdir(output);
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
        await menu('Export for web...');
        await page.waitForFunction(directory => { try { return require('fs').readFileSync(directory + '/story.js', 'utf8').startsWith('var storyContent = '); } catch { return false; } }, output);
        assert.deepEqual((await fs.readdir(output)).sort(), ['media', 'story.js']);
        assert.equal(await fs.readFile(path.join(output, 'media/public.txt'), 'utf8'), 'copied as-is');
        await page.waitForFunction(filename => JSON.parse(require('fs').readFileSync(filename)).webExport.directory === 'site', settings);
        const saved = JSON.parse(await fs.readFile(settings, 'utf8'));
        const menuState = await app.evaluate(({ Menu }) => {
            const items = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items || []);
            return {
                openEnabled: items.find(item => item.label === 'Open exported game').enabled,
                shortcut: items.find(item => item.label === 'Export for web...').accelerator,
                oldAction: items.some(item => item.label === 'Export story content only...')
            };
        });
        assert.deepEqual(menuState, { openEnabled: false, shortcut: 'CmdOrCtrl+Alt+S', oldAction: false });
        assert.equal(saved.extra, 42); assert.equal(saved.webExport.includeTemplate, false);
        assert.deepEqual(saved.webExport.include, ['media/**']);
        const data = await fs.readFile(path.join(output, 'story.js'));
        saved.webExport = { ...saved.webExport, template: null, includeTemplate: true, include: [] };
        await fs.writeFile(settings, JSON.stringify(saved));
        await page.evaluate(filename => require('electron').ipcRenderer.send('project-settings-needs-reload', filename), path.join(projectDir, 'story.ink'));
        await page.waitForFunction(() => document.querySelector('.web-template').textContent.includes('Classic'));
        await setValue('Updated story content.\n-> END\n');
        await webAction('.web-export', 'Export for web...');
        await page.waitForFunction(directory => require('fs').existsSync(directory + '/index.html'), output);
        assert.notDeepEqual(await fs.readFile(path.join(output, 'story.js')), data, 'Every export updates compiled data');
        assert.equal(await fs.readFile(path.join(output, 'media/public.txt'), 'utf8'), 'copied as-is', 'An empty include list preserves destination assets');
    });

    it('imports a template, exports a playable game and hot updates preserve the game and browser tab', async function() {
        const template = path.join(projectDir, 'Imported Classic');
        await fs.cp(path.join(sourceRoot, 'templates/classic'), template, { recursive: true });
        await save();
        await webAction('.web-template', null, 'web-template');
        const chooser = page.locator('#web-template-chooser'); await chooser.waitFor({ state: 'visible' });
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, template);
        await chooser.locator('[data-action=import]').click();
        await page.waitForFunction(() => !document.querySelector('#web-template-chooser fieldset').disabled);
        await chooser.getByRole('button', { name: 'Use template', exact: true }).click();
        await chooser.waitFor({ state: 'hidden' });
        const output = path.join(projectDir, 'web'); await fs.mkdir(output);
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
        await webAction('.web-export', 'Export for web...');
        // HTML is written last, after the story, runtime and template assets.
        await page.waitForFunction(directory => {
            try { return require('fs').readFileSync(directory + '/index.html', 'utf8').trimEnd().endsWith('</html>'); }
            catch { return false; }
        }, output);
        await web.goto(pathToFileURL(path.join(output, 'index.html')).href);
        await web.getByRole('link', { name: 'Enter', exact: true }).click(); await paintedText(web, 'Coins: 7.');
        const jsonTarget = path.join(projectDir, 'story.json');
        await app.evaluate((_, file) => { global.inkyTestPicker = { canceled: false, filePath: file }; }, jsonTarget);
        await menu('Export to JSON...');
        await page.waitForFunction(file => {
            try { return !!JSON.parse(require('fs').readFileSync(file, 'utf8')).root; } catch { return false; }
        }, jsonTarget);
        const jsonStory = new Story(JSON.parse(await fs.readFile(jsonTarget, 'utf8')));
        assert.equal(jsonStory.ContinueMaximally().trim(), 'A lantern glows.');
        jsonStory.ChooseChoiceIndex(0); assert.equal(jsonStory.ContinueMaximally().trim(), 'Coins: 7.');
        const scriptTarget = path.join(output, 'story.js');
        const settingsPath = path.join(projectDir, 'story.settings.json');
        const settings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
        settings.webExport.includeTemplate = false;
        await fs.writeFile(settingsPath, JSON.stringify(settings));
        await page.evaluate(filename => require('electron').ipcRenderer.send('project-settings-needs-reload', filename), path.join(projectDir, 'story.ink'));
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
        await fs.writeFile(scriptTarget, '// previous export');
        await menu('Export for web...');
        await page.waitForFunction(file => {
            try { return require('fs').readFileSync(file, 'utf8').startsWith('var storyContent = {'); } catch { return false; }
        }, scriptTarget);
        const exported = {}; vm.runInNewContext(await fs.readFile(scriptTarget, 'utf8'), exported);
        const scriptStory = new Story(exported.storyContent);
        assert.equal(scriptStory.ContinueMaximally().trim(), 'A lantern glows.');
        scriptStory.ChooseChoiceIndex(0); assert.equal(scriptStory.ContinueMaximally().trim(), 'Coins: 7.');
        await webAction('.browser-preview', null, 'live-browser-preview');
        await page.waitForFunction(() => !!require('./inkProject.js').InkProject.currentProject.browserPreview);
        const url = await app.evaluate(() => new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Live preview did not open a browser URL')), 15000);
            global.inkyTestPreviewUrl.then(url => { clearTimeout(timer); resolve(url); });
        }));
        await web.goto(url); await web.getByRole('link', { name: 'Enter', exact: true }).click(); await paintedText(web, 'Coins: 7.');
        await web.evaluate(() => { window.inkyTestNonce = 42; });
        await show('chapter.ink'); await setValue(longChapter.replace('Coins:', 'Balance:')); await save();
        await paintedText(web, 'Balance: 7.'); assert.equal(await web.evaluate(() => window.inkyTestNonce), 42);
        await webAction('.browser-preview', null, 'live-browser-preview');
    });
    it('configures local speech, records changed lines by policy and exports dynamic voice tags', async function() {
        this.timeout(45000);
        const http = require('node:http'), calls = [];
        const bytes = Buffer.alloc(46); bytes.write('RIFF'); bytes.writeUInt32LE(38, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(24000, 24); bytes.writeUInt32LE(48000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(2, 40);
        const server = http.createServer(async (req, res) => {
            const chunks = []; for await (const chunk of req) chunks.push(chunk);
            calls.push({ ...JSON.parse(Buffer.concat(chunks)), authorization: req.headers.authorization });
            res.writeHead(200, { 'Content-Type': 'audio/wav' }); res.end(bytes);
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        try {
            await show('chapter.ink');
            const chapter = '=== clinic ===\nHello. # id: greeting\nBring the supplies. # id: medic # speaker: Medic\nYou have {coins} coins. # id: balance # narration: dynamic # voice: grete\n-> END\n';
            await setValue(chapter); await show('story.ink');
            await setValue('# title: Narrated clinic\n# voice: samantha\n# voice_option: sadie\n# voice_option: grete\n# character_voice: \\["Medic","sadie"\\]\nINCLUDE chapter.ink\nVAR coins = 3\n-> clinic\n');
            await save();
            const settings = page.locator('.story-settings');
            const openSettings = async () => { if (!await settings.isVisible()) await page.locator('#story-settings').click(); };
            await openSettings();
            await settings.getByLabel('Narration update policy').selectOption('manual');
            await settings.getByLabel('Speech endpoint', { exact: true }).fill('http://127.0.0.1:' + server.address().port + '/v1/audio/speech');
            await settings.getByLabel('Speech model', { exact: true }).fill('test-speech');
            await settings.getByLabel('Speech API key', { exact: true }).fill('local-test-secret');
            await settings.getByLabel('Remember API key securely on this computer').uncheck();
            await settings.getByRole('button', { name: 'Save connection', exact: true }).click();
            await settings.getByText('Speech connection saved on this computer.', { exact: true }).waitFor();
            const generate = settings.getByRole('button', { name: 'Generate / update audio', exact: true });
            await generate.click();
            await page.waitForFunction(folder => { try { return Object.keys(JSON.parse(require('fs').readFileSync(folder + '/story-assets.json')).audio).length === 2; } catch { return false; } }, projectDir);
            assert.deepEqual(calls.map(call => [call.input, call.voice]), [['Hello.', 'samantha'], ['Bring the supplies.', 'sadie']]);
            assert(calls.every(call => call.authorization === 'Bearer local-test-secret' && call.response_format === 'wav'));
            await generate.click(); await settings.getByText('0 clips recorded · 1 dynamic line', { exact: true }).waitFor(); assert.equal(calls.length, 2);
            await settings.getByRole('button', { name: '← Back to editor', exact: true }).click();
            await show('chapter.ink'); await page.getByRole('button', { name: 'Visual', exact: true }).click();
            await page.locator('.svelte-flow__node[data-id="chapter.ink#clinic"]').getByRole('button', { name: /^Edit / }).click();
            await page.evaluate(() => { const { EditorView } = require('@codemirror/view'); const view = EditorView.findFromDOM(document.querySelector('.text-content-editor .cm-editor')); view.dispatch({ selection: { anchor: view.state.doc.line(3).from } }); view.focus(); });
            const dynamic = page.getByRole('checkbox', { name: 'Generate narration during playback', exact: true });
            assert(await dynamic.isChecked()); await dynamic.uncheck(); await dynamic.check();
            assert((await value()).includes('voice: grete'));
            await page.getByRole('button', { name: 'Source', exact: true }).click();
            await setValue(chapter.replace('Hello.', 'Welcome.')); await save(); assert.equal(calls.length, 2);
            await openSettings(); await settings.getByLabel('Narration update policy').selectOption('ask');
            await app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_win, options) => ({ response: options?.title === 'Update story narration?' ? 1 : 0 }); });
            await settings.getByRole('button', { name: '← Back to editor', exact: true }).click(); await save();
            await page.locator('.author-narration-message').filter({ hasText: 'Recording postponed.' }).waitFor(); assert.equal(calls.length, 2);
            await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); });
            await save(); await page.waitForFunction(folder => JSON.parse(require('fs').readFileSync(folder + '/story-assets.json')).audio.greeting.text === 'Welcome.', projectDir); assert.equal(calls.length, 3);
            await openSettings(); await settings.getByLabel('Narration update policy').selectOption('automatic');
            await settings.getByRole('button', { name: '← Back to editor', exact: true }).click();
            await setValue(chapter.replace('Hello.', 'Welcome.').replace('Bring the supplies.', 'Bring the medicine.')); await save();
            await page.waitForFunction(folder => JSON.parse(require('fs').readFileSync(folder + '/story-assets.json')).audio.medic.text === 'Bring the medicine.', projectDir); assert.equal(calls.length, 4); assert.equal(calls.at(-1).voice, 'sadie');
            await fs.writeFile(path.join(projectDir, 'chapter.ink'), chapter.replace('Hello.', 'Welcome.').replace('Bring the supplies.', 'Bring the bandages.'));
            await page.waitForFunction(folder => JSON.parse(require('fs').readFileSync(folder + '/story-assets.json')).audio.medic.text === 'Bring the bandages.', projectDir);
            assert.equal(calls.length, 5); assert.equal(calls.at(-1).voice, 'sadie');
            await webAction('.web-template', null, 'web-template');
            const chooser = page.locator('#web-template-chooser'); await chooser.waitFor({ state: 'visible' });
            const template = await chooser.locator('option').filter({ hasText: 'dimm-city — Library' }).getAttribute('value');
            await chooser.locator('select').selectOption(template); await chooser.getByRole('button', { name: 'Use template', exact: true }).click();
            await chooser.waitFor({ state: 'hidden' });
            const output = path.join(projectDir, 'published'); await fs.mkdir(output);
            await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
            await menu('Export for web...'); await page.waitForFunction(folder => require('fs').existsSync(folder + '/index.html'), output);
            const assets = JSON.parse(await fs.readFile(path.join(output, 'story-assets.json'), 'utf8'));
            assert.equal(assets.audio.greeting.text, 'Welcome.'); assert.equal(assets.audio.balance, undefined);
            assert.deepEqual(await fs.readFile(path.join(output, 'audio/medic.wav')), bytes);
            assert(!JSON.stringify(assets).includes('local-test-secret')); assert(!JSON.stringify(JSON.parse(await fs.readFile(path.join(projectDir, 'story.settings.json')))).includes('local-test-secret'));
            assert(!await fs.stat(path.join(output, 'story.narration.json')).then(() => true, () => false));
            const exported = {}; vm.runInNewContext(await fs.readFile(path.join(output, 'story.js'), 'utf8'), exported);
            const story = new Story(exported.storyContent); let found = false;
            while (story.canContinue) { story.Continue(); if (story.currentText.includes('coins')) { found = true; assert(story.currentTags.includes('narration: dynamic')); assert(story.currentTags.includes('voice: grete')); } }
            assert(found);
            await web.goto(pathToFileURL(path.join(output, 'index.html')).href);
            await web.locator('#begin').click(); await web.locator('#passages').filter({ hasText: 'Welcome.' }).waitFor();
            assert((await web.locator('#narration').getAttribute('src')).endsWith('audio/greeting.wav'));
            await web.locator('#continue').click(); await web.locator('#passages').filter({ hasText: 'Bring the bandages.' }).waitFor();
            assert((await web.locator('#narration').getAttribute('src')).endsWith('audio/medic.wav'));
            await web.locator('#continue').click(); await web.locator('#passages').filter({ hasText: 'You have 3 coins.' }).waitFor();
            assert(await web.locator('#voice-controls').isHidden());

            if (process.env.INKY_TEST_ARTIFACTS) { await openSettings(); await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'narration-settings.png') }); }
        } finally { await new Promise(resolve => server.close(resolve)); }
    });

});
