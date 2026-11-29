// Browser-level CSS contract: all toolbar actions remain visible and keyboard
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
                const components = await Promise.all(['authorStatus.js', 'previewPane.js'].map(name => fs.readFile(path.join(renderer, name), 'utf8')));
                await page.evaluate(([statusSource, previewSource]) => {
                    function load(source) { const module = { exports: {} }; new Function('module', source)(module); return module.exports; }
                    window.authorStatusView = load(statusSource).createAuthorStatus(document.querySelector('#author-status'), {});
                    window.authorStatusView.setState({ filename: 'A very long story filename.ink', phase: 'dirty', dirty: true });
                    window.previewView = load(previewSource).createPreviewPane(document.querySelector('#preview-pane'), { selectMode() {} });
                    window.previewView.setState({ previewMode: 'web', previewStatus: 'waiting' });
                }, components);
                const layout = await page.evaluate(() => {
                    const rect = element => { const { x, y, width, height, right, bottom } = element.getBoundingClientRect(); return { x, y, width, height, right, bottom }; };
                    const toolbar = document.querySelector('#toolbar');
                    return {
                        viewport: innerWidth, toolbar: rect(toolbar), main: rect(document.querySelector('#main')), authorStatus: rect(document.querySelector('#author-status')), panel: rect(document.querySelector('#problems-panel')),
                        buttons: [...toolbar.querySelectorAll('button')].map(button => ({ name: button.textContent.trim() || button.getAttribute('aria-label'), ...rect(button), clipped: button.scrollWidth > button.clientWidth + 1 })),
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
                    assert(button.x >= 0 && button.right <= width && button.bottom <= layout.toolbar.bottom, label + ' escapes the toolbar: ' + JSON.stringify({ button, toolbar: layout.toolbar }));
                    assert(!button.clipped, label + ' clips its label');
                }
                for (let i = 0; i < layout.buttons.length; i++) for (let j = i + 1; j < layout.buttons.length; j++) {
                    const a = layout.buttons[i], b = layout.buttons[j];
                    assert(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y, `${width}px: ${a.name} overlaps ${b.name}`);
                }
                assert(layout.main.y >= layout.toolbar.bottom - 1, 'editor/player overlaps toolbar');
                assert(layout.authorStatus.y >= layout.toolbar.bottom - 1, 'file status overlaps toolbar');
                assert(layout.main.y >= layout.authorStatus.bottom - 1, 'file status overlays editor/preview');
                assert(layout.main.bottom <= layout.panel.y + 1, 'Problems overlays editor/player instead of occupying space');
                assert(layout.main.height > 100, 'Problems leaves too little editing space');
                assert(!layout.overflow, 'window has horizontal overflow');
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
                const conflictLayout = await page.evaluate(() => ({
                    mainTop: document.querySelector('#main').getBoundingClientRect().top,
                    mainBottom: document.querySelector('#main').getBoundingClientRect().bottom,
                    statusBottom: document.querySelector('#author-status').getBoundingClientRect().bottom,
                    panelTop: document.querySelector('#problems-panel').getBoundingClientRect().top,
                    overflow: document.documentElement.scrollWidth > innerWidth
                }));
                assert(conflictLayout.mainTop >= conflictLayout.statusBottom - 1, 'conflict/recovery prompt overlays editor/preview');
                assert(conflictLayout.mainBottom <= conflictLayout.panelTop + 1, 'Problems overlaps conflict workspace');
                assert(conflictLayout.mainBottom - conflictLayout.mainTop > 100, 'conflict/recovery feedback leaves too little editing space');
                assert(!conflictLayout.overflow, 'conflict/recovery prompt widens window');
                await page.close();
            }
        }
        console.log('Toolbar and Problems layout: 12 width/theme combinations passed');
    } finally {
        if (browser) await browser.close();
        await fs.rm(root, { recursive: true, force: true });
    }
});
