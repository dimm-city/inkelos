// Layout checks mount the actual bundled component. The native story-map test
// separately verifies edits, compilation, save and shared source history.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { it: test } = require('mocha');

test('story settings keeps artwork, character mappings and voice management within the author pane', async function() {
    this.timeout(30000);
    const renderer = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'), 'app/renderer');
    const [tokens, css, bundle] = await Promise.all(['ui-tokens.css', 'story-map/generated/story-map.css', 'story-map/generated/story-map.cjs'].map(file => fs.readFile(path.join(renderer, file), 'utf8')));
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, chromiumSandbox: true });
    try {
        for (const [width, height, theme] of [[820,900,''], [560,650,'dark'], [330,420,'contrast']]) {
            const page = await browser.newPage({ viewport: { width, height } });
            const errors = []; page.on('pageerror', error => errors.push(error.message));
            await page.setContent(`<body class="window ${theme}" style="margin:0"><section id="story-settings-workspace" style="position:fixed;inset:0;overflow:auto;container-type:inline-size"></section></body>`);
            await page.addStyleTag({ content: tokens + css });
            await page.addScriptTag({ content: 'var exports = {};' + bundle + ';window.storyMap = exports;' });
            await page.evaluate(() => {
                const instance = window.storyMap.mountStorySettings(document.querySelector('#story-settings-workspace'), { storyCatalog() { return false; }, storyDefaults() { return false; }, closeStorySettings() {}, narrationSubscribe() { return () => {}; }, async narrationSettings() { return { provider: { endpoint: '', model: '', hasKey: false, rememberKey: true }, policy: 'ask' }; }, async saveNarrationProvider() {}, async setNarrationPolicy() {}, async generateNarration() {} });
                instance.update({ story: { title: 'A Light for the Clinic', root: { file: {}, filename: 'stories/the-clinic-and-the-lantern.ink', images: {}, ownNarration: {} },
                    savedVoices: ['samantha', 'sadie'], voices: ['samantha', 'sadie'], characters: [{ name: 'The night-shift medic with a long name', voice: 'sadie' }], usedCharacters: [], usedVoices: [], speakers: ['Narrator'] }, error: null });
            });
            await page.getByRole('heading', { name: 'Story settings', exact: true }).waitFor();
            await page.locator('.manage-voices summary').click();
            await page.getByRole('button', { name: '+ Add character…', exact: true }).click();
            await page.getByRole('button', { name: '+ Add voice…', exact: true }).click();
            for (const control of await page.locator('button:visible,input:visible,select:visible,summary:visible').all()) {
                await control.focus(); const box = await control.boundingBox();
                assert(box.x >= -1 && box.x + box.width <= width + 1, 'Story settings control escapes the author pane');
                assert(box.y >= -1 && box.y + box.height <= height + 1, 'Keyboard focus must reveal the settings control');
            }
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(errors, []);
            if (process.env.INKY_TEST_ARTIFACTS) { await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true }); await page.locator('#story-settings-workspace').evaluate(el => el.scrollTop = 0); await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, `story-settings-${width}-${theme || 'light'}.png`) }); }
            await page.close();
        }
    } finally { await browser.close(); }
});

test('story inspector keeps properties, errors and writing usable at narrow/short sizes in every theme', async function() {
    this.timeout(30000);
    const renderer = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'), 'app/renderer');
    const [tokens, css, bundle] = await Promise.all(['ui-tokens.css', 'story-map/generated/story-map.css', 'story-map/generated/story-map.cjs'].map(file => fs.readFile(path.join(renderer, file), 'utf8')));
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, chromiumSandbox: true });
    let page;
    try {
        const cases = [[820,850,'','normal'], [560,850,'dark','connections'], [330,420,'dark','long-title'],
            [330,420,'contrast','error'], [560,420,'focus','empty'], [330,850,'','connections'], [820,850,'contrast','multiple'], [330,850,'dark','multiple']];
        for (const [width, height, theme, variant] of cases) {
            page = await browser.newPage({ viewport: { width, height } });
            const errors = []; page.on('pageerror', error => errors.push(error.message));
            await page.setContent(`<html><body class="window ${theme}" style="margin:0;position:fixed;inset:0"><div id="story-map-workspace"></div></body></html>`);
            await page.addStyleTag({ content: tokens + css });
            await page.addScriptTag({ content: 'var exports = {};' + bundle + ';window.storyMap = exports;' });
            await page.evaluate(variant => {
                const title = variant === 'long-title' ? 'an_exceptionally_long_knot_name_that_must_remain_readable_without_overflow' : 'night_market';
                const text = { from: 0, text: 'Rain falls over the night market.\nThe lantern keeper is still waiting.',
                    defaults: { speaker: 'Narrator', voice: 'samantha' }, paragraphs: [
                        { from: 0, text: 'Rain falls over the night market.', index: 0, id: 'market_rain', own: { speaker: 'Medic' }, speaker: 'Medic', voice: 'samantha' },
                        { from: 34, text: 'The lantern keeper is still waiting.', index: 1, id: 'market_keeper', own: { speaker: 'Medic', voice: 'sadie' }, speaker: 'Medic', voice: 'sadie' }
                    ] };
                const blocks = variant === 'multiple' ? [text, { from: 100, text: 'A second paragraph beyond the choice.' }] : [text];
                const selected = { id: 'night_market', title, kind: 'Knot', filename: 'chapters/the-night-market-and-the-lantern-keeper.ink', path: title,
                    ownNarration: {}, inheritedNarration: { speaker: 'Narrator', voice: 'samantha' }, narrationOptions: { speakers: ['Narrator', 'Medic'], voices: ['samantha', 'sadie'] },
                    connections: variant === 'empty' ? [] : [{ id: 'c', destination: 'home', kind: 'Divert', row: 23 }], textBlocks: blocks };
                const model = { nodes: [{ id: 'home', data: { title: 'home', path: 'home', kind: 'Knot' }, type: 'story', position: { x: 0, y: 0 } }],
                    edges: [], selected, connection: null, pending: null,
                    error: variant === 'error' ? 'This name is also used in logic or metadata. Rename it in Source. '.repeat(12) : null,
                    editing: true, text, textKey: 'text' };
                window.narrationEdits = [];
                const instance = window.storyMap.mountStoryMap(document.querySelector('#story-map-workspace'), {
                    editText(block, text) { return { ...block, text }; }, history() { return false; }, narrationDefaults() { return false; }, paragraphNarration(block, index, fields) { window.narrationEdits.push(fields); return false; }, images() { return false; }
                });
                instance.update(model);
            }, variant);
            const text = page.getByRole('textbox', { name: 'Text content', exact: true });
            await text.waitFor();
            const layout = await page.evaluate(() => {
                const host = document.querySelector('.text-content-editor'), editor = host.querySelector('.cm-editor');
                return { viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth, host: host.getBoundingClientRect().height, editor: editor.getBoundingClientRect().height };
            });
            const narrationWidth = await page.locator('.paragraph-controls').evaluate(el => ({
                strip: el.getBoundingClientRect().width, parent: el.parentElement.clientWidth
            }));
            assert(Math.abs(narrationWidth.strip - narrationWidth.parent) < 1,
                `${width}px ${variant}: paragraph narration must span the writing card (${JSON.stringify(narrationWidth)})`);
            const voice = page.getByRole('combobox', { name: 'Paragraph voice', exact: true });
            await voice.focus(); await voice.selectOption('sadie');
            assert.deepEqual(await page.evaluate(() => window.narrationEdits), [{ voice: 'sadie' }]);
            assert.equal(await voice.inputValue(), '', 'Rejected edits must restore the automatic voice option');
            await voice.selectOption('');
            assert.deepEqual(await page.evaluate(() => window.narrationEdits), [{ voice: 'sadie' }, { voice: null }], 'Voice reset must not reset character metadata');
            assert(await voice.evaluate(el => el === document.activeElement), 'Voice selection should retain keyboard focus');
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
            if (width === 820 && variant === 'normal') {
                assert(await page.locator('.inspector-properties').evaluate(el => el.getBoundingClientRect().height < 310),
                    'Closed optional properties should leave the writing surface visible');
                if (process.env.INKY_TEST_ARTIFACTS) { await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.INKY_TEST_ARTIFACTS, 'inspector-compact-default.png') }); }
            }
            for (const summary of await page.locator('.inspector-properties summary').all()) await summary.click();
            for (const control of await page.locator('.map-inspector input:enabled,.map-inspector select:enabled,.map-inspector button:enabled,.map-inspector summary').all()) {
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

test('canvas connection controls stay usable without covering the diagram with properties', async function() {
    this.timeout(30000);
    const renderer = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'), 'app/renderer');
    const [tokens, css, bundle] = await Promise.all(['ui-tokens.css', 'story-map/generated/story-map.css', 'story-map/generated/story-map.cjs'].map(file => fs.readFile(path.join(renderer, file), 'utf8')));
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, chromiumSandbox: true });
    try {
        for (const [width,height,theme] of [[760,760,''],[330,460,'dark'],[260,400,'contrast'],[560,420,'focus']]) {
            const page = await browser.newPage({ viewport: {width,height} }), errors=[];
            page.on('pageerror',error=>errors.push(error.message));
            await page.setContent(`<html><body class="window ${theme}" style="margin:0;position:fixed;inset:0"><div id="story-map-workspace"></div></body></html>`);
            await page.addStyleTag({content:tokens+css});
            await page.addScriptTag({content:'var exports = {};'+bundle+';window.storyMap=exports;'});
            await page.evaluate(()=>{
                const nodes = ['start','home'].map((id,index)=>({id,type:'story',position:{x:index*300,y:0},data:{title:id,path:id,kind:'Knot',canTarget:true}}));
                const model={nodes,edges:[],selected:null,connection:null,pending:{sourceId:'start'},error:null,editing:false,text:null};
                window.connectionCalls=[];
                const view=window.storyMap.mountStoryMap(document.querySelector('#story-map-workspace'),{
                    chooseTarget(id){model.pending={...model.pending,targetId:id};view.update({...model});},
                    connect(connection,value){window.connectionCalls.push({connection,value});model.pending=null;view.update({...model});},
                    cancelConnection(){model.pending=null;model.connection=null;view.update({...model});}
                });view.update(model);
            });
            const controls=page.getByRole('region',{name:'Connection controls',exact:true});await controls.waitFor();
            assert.equal(await page.getByRole('region',{name:'Story map inspector',exact:true}).isVisible(),false);
            assert.equal(await page.locator('.map-canvas').evaluate(el=>el.inert),false);
            assert(await page.getByRole('button',{name:'Add connection',exact:true}).isDisabled());
            await page.getByLabel('New connection destination',{exact:true}).selectOption('home');
            await page.getByLabel('Choice text',{exact:true}).fill('Go home');
            const box=await controls.boundingBox();assert(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height,'Quick controls stay within the canvas');
            for (const control of await controls.locator('input,select,button').all()) {
                await control.focus();const rect=await control.boundingBox();
                assert(rect.x>=0&&rect.x+rect.width<=width,'A connection control escapes the canvas');
                assert(rect.y>=0&&rect.y+rect.height<=height,'Focused controls must scroll into view');
            }
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
            if(process.env.INKY_TEST_ARTIFACTS) {
                await fs.mkdir(process.env.INKY_TEST_ARTIFACTS,{recursive:true});
                await page.screenshot({path:path.join(process.env.INKY_TEST_ARTIFACTS,`canvas-connection-${width}-${theme||'light'}.png`)});
            }
            await page.getByLabel('Choice text',{exact:true}).press('Enter');await controls.waitFor({state:'hidden'});
            assert.deepEqual(await page.evaluate(()=>window.connectionCalls),[{connection:{sourceId:'start',targetId:'home'},value:{kind:'choice',text:'Go home'}}]);
            assert.deepEqual(errors,[]);await page.close();
        }
    } finally {await browser.close();}
});
