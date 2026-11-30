// Layout checks mount the actual bundled component. The native story-map test
// separately verifies edits, compilation, save and shared source history.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { it: test } = require('mocha');

test('story inspector keeps properties, errors and writing usable at narrow/short sizes in every theme', async function() {
    this.timeout(30000);
    const renderer = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'), 'app/renderer');
    const [tokens, css, bundle] = await Promise.all(['ui-tokens.css', 'story-map/generated/story-map.css', 'story-map/generated/story-map.cjs'].map(file => fs.readFile(path.join(renderer, file), 'utf8')));
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, chromiumSandbox: true });
    let page;
    try {
        const cases = [[820,850,'','normal'], [560,850,'dark','pending'], [330,420,'dark','long-title'],
            [330,420,'contrast','error'], [560,420,'focus','empty'], [330,850,'','pending'], [820,850,'contrast','multiple']];
        for (const [width, height, theme, variant] of cases) {
            page = await browser.newPage({ viewport: { width, height } });
            const errors = []; page.on('pageerror', error => errors.push(error.message));
            await page.setContent(`<html><body class="window ${theme}" style="margin:0;position:fixed;inset:0"><div id="story-map-workspace"></div></body></html>`);
            await page.addStyleTag({ content: tokens + css });
            await page.addScriptTag({ content: 'var exports = {};' + bundle + ';window.storyMap = exports;' });
            await page.evaluate(variant => {
                const title = variant === 'long-title' ? 'an_exceptionally_long_knot_name_that_must_remain_readable_without_overflow' : 'night_market';
                const text = { from: 0, text: 'Rain falls over the night market.\nThe lantern keeper is still waiting.' };
                const blocks = variant === 'multiple' ? [text, { from: 100, text: 'A second paragraph beyond the choice.' }] : [text];
                const selected = { id: 'night_market', title, kind: 'Knot', filename: 'chapters/the-night-market-and-the-lantern-keeper.ink', path: title,
                    connections: variant === 'empty' ? [] : [{ id: 'c', destination: 'home', kind: 'Divert', row: 23 }], textBlocks: blocks };
                const model = { nodes: [{ id: 'home', data: { title: 'home', path: 'home', kind: 'Knot' }, type: 'story', position: { x: 0, y: 0 } }],
                    edges: [], selected, connection: null, pending: variant === 'pending' ? { sourceId: 'night_market', targetId: 'home' } : null,
                    error: variant === 'error' ? 'This name is also used in logic or metadata. Rename it in Source. '.repeat(12) : null,
                    editing: true, text, textKey: 'text' };
                const instance = window.storyMap.mountStoryMap(document.querySelector('#story-map-workspace'), {
                    editText(block, text) { return { ...block, text }; }, history() { return false; }
                });
                instance.update(model);
            }, variant);
            const text = page.getByRole('textbox', { name: 'Text content', exact: true });
            await text.waitFor();
            const layout = await page.evaluate(() => {
                const host = document.querySelector('.text-content-editor'), editor = host.querySelector('.cm-editor');
                return { viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth, host: host.getBoundingClientRect().height, editor: editor.getBoundingClientRect().height };
            });
            assert(layout.scrollWidth <= layout.viewport, `${width}px ${variant}: horizontal overflow`);
            assert(Math.abs(layout.host - layout.editor) < 1, 'CodeMirror must fill the writing surface, including its blank area');
            assert(await page.locator('.map-canvas').evaluate(el => el.inert), 'covered graph controls must not remain in the tab order');
            const title = page.locator('.inspector-header h2');
            assert.equal(await title.getAttribute('title'), await title.textContent(), 'the complete section title stays available');
            if (variant === 'long-title') assert(await title.evaluate(el => el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) * 2 + 1), 'long names must not dominate the header');
            if (variant === 'error') {
                const alert = page.getByRole('alert'), box = await alert.boundingBox();
                assert(box.y >= 0 && box.y + box.height <= height && box.height < height / 3, 'error details remain visible without taking over the editor');
                await alert.focus(); await page.keyboard.press('ArrowDown');
                await page.waitForFunction(() => document.querySelector('.map-error').scrollTop > 0);
            }
            for (const control of await page.locator('.map-inspector input,.map-inspector select,.map-inspector button').all()) {
                await control.focus();
                const box = await control.boundingBox();
                assert(box.x >= -1 && box.x + box.width <= width + 1, 'property control escapes the panel');
                assert(box.y >= -1 && box.y + box.height <= height + 1, 'focused property control must be scrolled into view');
            }
            if (process.env.INKY_TEST_ARTIFACTS) {
                await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true });
                await page.locator('.inspector-body').evaluate(el => el.scrollTop = 0);
                await page.locator('.inspector-properties').evaluate(el => el.scrollTop = 0);
                await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, `story-map-inspector-${width}-${height}-${theme || 'light'}-${variant}.png`) });
            }
            await text.scrollIntoViewIfNeeded();
            const writing = await page.locator('.text-content-editor').boundingBox();
            await page.mouse.click(writing.x + writing.width / 2, writing.y + Math.min(writing.height - 12, 100));
            assert(await text.evaluate(el => el === document.activeElement), 'clicking the blank writing surface focuses CodeMirror');
            await text.fill(Array.from({ length: 200 }, (_, i) => `Paragraph ${i + 1}: The lantern keeper is still waiting.`).join('\n'));
            await page.keyboard.press((process.platform === 'darwin' ? 'Meta' : 'Control') + '+End');
            await page.waitForFunction(() => document.querySelector('.text-content-editor .cm-scroller').scrollTop > 0);
            assert.deepEqual(errors, []);
            await page.close(); page = null;
        }
    } finally { if (page) await page.close(); await browser.close(); }
});
