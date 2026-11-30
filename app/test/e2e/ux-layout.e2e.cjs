// Browser-level CSS contract: contextual toolbar actions remain usable and keyboard
// focusable, and opening Problems leaves actual space for the editor/player.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');
const { it: test } = require('mocha');

function contrast(foreground, background) {
    const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
        value /= 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const a = luminance(foreground), b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('toolbar and Problems retain usable layout and focus at narrow widths in every theme', async function() {
    this.timeout(30000);
    const renderer = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'), 'app/renderer');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-ui-layout-'));
    let browser;
    try {
        const index = (await fs.readFile(path.join(renderer, 'index.html'), 'utf8'))
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace('<head>', `<head><base href="${pathToFileURL(renderer + path.sep).href}">`)
            .replace('<html>', '<html class="linux">');
        await fs.writeFile(path.join(root, 'index.html'), index);
        browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, chromiumSandbox: true });
        for (const width of [1300, 700, 350]) {
            for (const theme of ['', 'dark', 'contrast', 'focus']) {
                const page = await browser.newPage({ viewport: { width, height: 730 } });
                await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
                await page.locator('.window').evaluate((element, theme) => { if (theme) element.classList.add(theme); }, theme);
                const problems = await fs.readFile(path.join(renderer, 'problemsPanel.js'), 'utf8');
                await page.evaluate(source => {
                    const exports = {}; new Function('exports', source)(exports);
                    window.problems = exports.createProblemsPanel(document.querySelector('#problems-panel'), document.querySelector('.problems-toggle'), () => {});
                    window.problems.update(['ERROR', 'WARNING', 'TODO'].map(type => ({type, filename: 'A very long chapter file.ink', lineNumber: 24, message: 'A target needs fixing; this is a long message that must wrap instead of widening the panel.'})));
                }, problems);
                const components = await Promise.all(['authorStatus.js', 'previewPane.js', 'split.js'].map(name => fs.readFile(path.join(renderer, name), 'utf8')));
                await page.evaluate(([statusSource, previewSource, splitSource]) => {
                    function load(source) { const module = { exports: {} }; new Function('module', source)(module); return module.exports; }
                    window.paneSplits = load(splitSource).initializeSplitters(document);
                    window.authorStatusView = load(statusSource).createAuthorStatus(document.querySelector('#author-status'), {});
                    window.authorStatusView.setState({ filename: 'A very long story filename.ink', phase: 'dirty', dirty: true });
                    window.previewView = load(previewSource).createPreviewPane(document.querySelector('#preview-pane'), { selectMode() {} });
                    window.previewView.setState({ previewMode: 'web', previewStatus: 'waiting' });
                }, components);
                const settleFooter = () => page.waitForFunction(() => {
                    const content = document.querySelector('.window-content');
                    const footer = document.querySelector('#workspace-status').getBoundingClientRect();
                    return Math.abs(parseFloat(getComputedStyle(content).getPropertyValue('--ui-status-height')) - footer.height) < 1;
                });
                await settleFooter();
                const layout = await page.evaluate(() => {
                    const rect = element => { const { x, y, width, height, right, bottom } = element.getBoundingClientRect(); return { x, y, width, height, right, bottom }; };
                    const toolbar = document.querySelector('#toolbar');
                    return {
                        navigation: rect(toolbar.querySelector('.story-toolbar__navigation')), previewTools: rect(document.querySelector('.preview-modes')), footer: rect(document.querySelector('#workspace-status')),
                        author: rect(document.querySelector('#author-pane')), editorContent: rect(document.querySelector('.author-content')), preview: rect(document.querySelector('#preview-pane')), previewContent: rect(document.querySelector('.preview-content')), viewport: innerWidth, toolbar: rect(toolbar), main: rect(document.querySelector('#main')), authorStatus: rect(document.querySelector('#author-status')), panel: rect(document.querySelector('#problems-panel')),
                        buttons: [...document.querySelectorAll('.pane-toolbar button')].filter(button => button.getBoundingClientRect().width > 0).map(button => ({ name: button.textContent.trim() || button.getAttribute('aria-label'), ...rect(button), clipped: button.scrollWidth > button.clientWidth + 1, headerBottom: button.closest('.pane-toolbar').getBoundingClientRect().bottom })),
                        overflow: document.documentElement.scrollWidth > innerWidth,
                        selectScheme: getComputedStyle(document.querySelector('#problem-severity')).colorScheme,
                        textColors: [...document.querySelectorAll('#problems-panel .problem-severity, #problems-panel .problem-location, #problems-panel .problem-message')].map(element => ({foreground: getComputedStyle(element).color, background: getComputedStyle(document.querySelector('#problems-panel')).backgroundColor}))
                    };
                });
                assert.equal(layout.selectScheme, theme ? 'dark' : 'light', 'native Problems controls must follow the selected theme');
                for (const colors of layout.textColors) assert(contrast(colors.foreground, colors.background) >= 4.5, 'Problems text has insufficient contrast');
                for (const button of layout.buttons) {
                    const label = `${width}px ${theme || 'light'}: ${button.name}`;
                    assert(button.width >= 24 && button.height >= 24, label + ' has a small target');
                    assert(button.x >= 0 && button.right <= width && button.bottom <= button.headerBottom, label + ' escapes the toolbar: ' + JSON.stringify({ button, toolbar: layout.toolbar }));
                    assert(!button.clipped, label + ' clips its label');
                }
                for (let i = 0; i < layout.buttons.length; i++) for (let j = i + 1; j < layout.buttons.length; j++) {
                    const a = layout.buttons[i], b = layout.buttons[j];
                    assert(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y, `${width}px: ${a.name} overlaps ${b.name}`);
                }
                assert.equal(await page.locator('#toolbar').evaluate(el => el.parentElement.id), 'author-pane');
                assert.equal(await page.locator('.preview-modes').evaluate(el => el.parentElement.id), 'preview-pane');
                assert(Math.abs(layout.toolbar.width - layout.author.width) < 1, 'Authoring toolbar belongs to its panel');
                assert(Math.abs(layout.previewTools.width - layout.preview.width) < 1, 'Playback toolbar belongs to its panel');
                assert(Math.abs(layout.previewTools.x - layout.preview.x) < 1, 'Playback toolbar aligns naturally with preview');
                assert(layout.editorContent.y >= layout.toolbar.bottom - 1, 'Source must be below its own toolbar');
                assert(layout.previewContent.y >= layout.previewTools.bottom - 1, 'Preview must be below its own toolbar');
                assert(layout.authorStatus.y >= layout.main.bottom - 1, 'File status belongs below the workspace');
                assert(Math.abs(layout.authorStatus.right - (width - 8)) < 1, 'File status aligns to bottom right');
                assert(layout.panel.bottom <= layout.footer.y + 1, 'Problems overlaps the status bar');
                assert(layout.main.bottom <= layout.panel.y + 1, 'Problems overlays editor/player instead of occupying space');
                assert(layout.main.height > 100, 'Problems leaves too little editing space');
                assert(!layout.overflow, 'window has horizontal overflow');
                await page.evaluate(() => {
                    document.querySelector('.step-back').hidden = true;
                    document.querySelector('.rewind').textContent = 'Rewind';
                    document.querySelector('#web-status').hidden = false;
                    document.querySelector('#web-status').open = true;
                });
                const options = await page.locator('.web-options').boundingBox();
                assert(options.x >= width / 2 && options.x + options.width <= width, 'Web options stay inside the right toolbar half');
                for (const button of await page.locator('.web-options button').all()) {
                    assert.equal(await button.evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'Web option labels wrap without clipping');
                }
                await page.locator('#web-status').evaluate(menu => { menu.open = false; });
                await page.locator('.problems-toggle').focus();
                const outline = await page.locator('.problems-toggle').evaluate(element => getComputedStyle(element).outlineStyle);
                assert.notEqual(outline, 'none', 'keyboard focus has no visible indicator');
                await page.locator('#web-template-chooser').evaluate(dialog => dialog.showModal());
                const chooser = await page.locator('#web-template-chooser').boundingBox();
                assert(chooser.x >= 0 && chooser.x + chooser.width <= width, 'template dialog escapes the viewport');
                await page.locator('#web-template-chooser').evaluate(dialog => dialog.close());
                await page.evaluate(() => {
                    window.authorStatusView.setState({ filename: 'story.ink', phase: 'conflict', dirty: true,
                        conflict: { filename: '/home/author/projects/a-long-project-name/chapters/a-long-chapter-name.ink' } });
                    window.authorStatusView.setRecovery({ projectName: '/home/author/projects/recovered-story.ink', fileCount: 2 });
                });
                await page.getByRole('button', { name: 'Restore', exact: true }).focus();
                assert.notEqual(await page.getByRole('button', { name: 'Restore', exact: true }).evaluate(element => getComputedStyle(element).outlineStyle), 'none');
                await settleFooter();
                const conflictLayout = await page.evaluate(() => ({
                    mainTop: document.querySelector('#main').getBoundingClientRect().top,
                    mainBottom: document.querySelector('#main').getBoundingClientRect().bottom,
                    footerTop: document.querySelector('#workspace-status').getBoundingClientRect().top,
                    footerOverflow: getComputedStyle(document.querySelector('#workspace-status')).overflow,
                    panelTop: document.querySelector('#problems-panel').getBoundingClientRect().top,
                    overflow: document.documentElement.scrollWidth > innerWidth
                }));
                assert(conflictLayout.mainBottom <= conflictLayout.footerTop + 1, 'conflict/recovery footer overlays editor/preview');
                assert(['auto', 'hidden'].includes(conflictLayout.footerOverflow), 'Long footer content must be clipped to its own scroll area');
                assert(conflictLayout.mainBottom <= conflictLayout.panelTop + 1, 'Problems overlaps conflict workspace');
                assert(conflictLayout.mainBottom - conflictLayout.mainTop > 100, 'conflict/recovery feedback leaves too little editing space');
                assert(!conflictLayout.overflow, 'conflict/recovery prompt widens window');
                const authorBefore = await page.locator('#author-pane').boundingBox();
                await page.getByRole('button', {name:'Collapse Files and Outline panel',exact:true}).click();
                await page.getByRole('button', {name:'Collapse Debug and Preview panel',exact:true}).click();
                for (const selector of ['.sidebar', '#preview-pane']) assert(Math.abs((await page.locator(selector).boundingBox()).width - 36) < 1, 'Collapsed panel must leave a compact rail');
                assert((await page.locator('#author-pane').boundingBox()).width > authorBefore.width);
                assert.equal(await page.locator('.preview-content').isVisible(), false);
                assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
                const restore = page.getByRole('button', {name:'Expand Debug and Preview panel',exact:true});
                await restore.focus(); await page.keyboard.press('Enter');
                await page.getByRole('button', {name:'Expand Files and Outline panel',exact:true}).click();
                assert.equal(await page.locator('.preview-content').isVisible(), true);
                assert(Math.abs((await page.locator('#author-pane').boundingBox()).width - authorBefore.width) < 1);
                await page.close();
            }
        }
        console.log('Toolbar and Problems layout: 12 width/theme combinations passed');
    } finally {
        if (browser) await browser.close();
        await fs.rm(root, { recursive: true, force: true });
    }
});
