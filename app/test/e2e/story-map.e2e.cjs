const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright-core');
const { closeElectron } = require('./electron-lifecycle.cjs');
const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const story = '# title: Night market\nINCLUDE market.ink\n-> start\n=== start ===\nRain falls on the square.\n* [Visit market]\n    -> shop\n* [Go home]\n    -> home\n=== home ===\nYou are home.\n-> END\n\n=== quiet ===\n* [Wait a little]\n    A quiet moment.\n- Back here.\n-> END\n=== function twice(value) ===\n~ return value * 2\n=== function add_one(value) ===\n~ return value + 1\n';

describe('Svelte Story Map in the real app', function() {
    this.timeout(60000);
    it('owns three panel toolbars, edits text and structural properties, and preserves preview and source history', async function() {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-story-map-e2e-'));
        const projectDir = path.join(root, 'project');
        const filename = path.join(projectDir, 'story.ink');
        let app, page; const errors = [];
        const launch = async (marketText = 'The market glows.') => {
            const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
            app = await _electron.launch({
                executablePath: path.resolve(process.env.INKY_EXECUTABLE || process.env.ELECTRON_EXECUTABLE || require('electron')),
                args: [...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
                    ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []), '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')],
                env, cwd: sourceRoot, chromiumSandbox: true
            });
            const initial = await app.firstWindow(); await initial.waitForFunction(() => document.querySelector('.cm-content'));
            const opened = app.waitForEvent('window');
            await app.evaluate(({ dialog, Menu }, filename) => {
                dialog.showMessageBox = async () => ({ response: 0 }); dialog.showOpenDialogSync = () => [filename];
                const item = Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'File').submenu.items.find(item => item.label === 'Open...');
                setImmediate(() => item.click());
            }, filename);
            page = await opened; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(8000);
            await page.locator('#editor .cm-content').waitFor({ state: 'attached' });
            await page.waitForFunction(() => require('./inkProject').InkProject.currentProject?.ready && require('./inkProject').InkProject.currentProject.files.length === 2);
            await page.evaluate(() => {
                const ipc = require('electron').ipcRenderer;
                ipc.on('compile-complete', (event, sessionId) => {
                    if (window.jQuery('#player .hiddenBuffer .innerText').data('sessionId') === sessionId) window.storyMapCompiledId = sessionId;
                });
                ipc.on('play-requires-input', (event, sessionId) => {
                    if (sessionId === window.storyMapCompiledId) window.storyMapPromptId = sessionId;
                });
            });
            await (await app.browserWindow(initial)).evaluate(window => window.hide());
            const size = await (await app.browserWindow(page)).evaluate(window => { window.setSize(1500, 950); window.focus(); return window.getContentSize(); });
            await page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,size);
            for(const [header,panel] of [['navigation-toolbar','.sidebar'],['toolbar','#author-pane'],['preview-toolbar','#preview-pane']]) {
                assert.equal(await page.locator('#'+header).evaluate((el,panel)=>el.parentElement.matches(panel),panel),true);
            }
            await page.getByRole('button',{name:'Preview',exact:true}).click();
            const frame=page.frameLocator('#web-preview iframe');
            await frame.getByText('Visit market',{exact:true}).click();await frame.getByText(marketText,{exact:true}).waitFor();
            await frame.locator('body').evaluate(()=>{window.storyMapPreviewNonce=123});
            const bounds = await page.locator('#preview-pane').boundingBox();
            await page.getByRole('button',{name:'Visual',exact:true}).click();
            await page.locator('.svelte-flow__node[data-id="story.ink#start"]').waitFor();
            assert(await page.locator('.preview-modes').isVisible());assert.deepEqual(await page.locator('#preview-pane').boundingBox(),bounds);
            await page.getByRole('button',{name:'Outline',exact:true}).click();await page.locator('#knot-stitch-wrapper').waitFor({state:'visible'});
            assert.equal(await page.locator('#file-nav-wrapper').isVisible(),false);
            await page.getByRole('button',{name:'Files',exact:true}).click();
            await page.getByRole('button',{name:'Source',exact:true}).click();await page.getByRole('button',{name:'Visual',exact:true}).click();
            assert.equal(await frame.locator('body').evaluate(()=>window.storyMapPreviewNonce),123);
            await frame.getByText(marketText,{exact:true}).waitFor();
            await page.getByRole('button',{name:'Debug',exact:true}).click();assert(await page.locator('#story-map-workspace').isVisible());
        };
        const value = () => page.evaluate(() => require('./editorView').EditorView.getValue());
        const contains = text => page.waitForFunction(text=>require('./editorView').EditorView.getValue().includes(text),text);
        const close = async()=>{const button=page.getByRole('button',{name:'Back to map',exact:true});if(await button.isVisible())await button.click();};
        const card = id => page.locator('.svelte-flow__node[data-id="'+id+'"]');
        const select = async id=>{await close();await card(id).getByRole('button',{name:/^Edit /}).click();};
        // Showing the map re-measures every card in one batch; until then cards are hidden and ports ignore drags.
        const undoSource = async()=>{await page.getByRole('button',{name:'Source',exact:true}).click();await page.locator('#editor .cm-content').focus();await page.keyboard.press(modifier+'+z');await page.getByRole('button',{name:'Visual',exact:true}).click();await card('story.ink#home').waitFor();};
        const selectSourceText = text=>page.evaluate(text=>{
            const {EditorView}=require('@codemirror/view');const view=EditorView.findFromDOM(document.querySelector('#editor .cm-editor'));
            const from=view.state.doc.toString().indexOf(text);if(from<0)throw Error('Missing source '+text);
            view.dispatch({selection:{anchor:from,head:from+text.length},effects:EditorView.scrollIntoView(from)});view.focus();
        },text);
        const drag=async(from,to)=>{const a=await from.boundingBox(),b=await to.boundingBox();assert(a&&b);await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:16});await page.mouse.up();};
        try {
            await fs.mkdir(projectDir);await fs.writeFile(filename,story);await fs.writeFile(path.join(projectDir,'market.ink'),'=== shop ===\nThe market glows.\n-> END\n');await launch();
            assert.equal(await fs.readFile(filename,'utf8'),story);
            const originalSource = await value(), group = card('@functions');
            await group.getByRole('button',{name:'Expand Functions',exact:true}).waitFor();
            assert.equal(await card('story.ink#twice').count(),0,'Functions belong inside the collapsed Functions card');
            assert.equal(await group.getByRole('button',{name:'Open function twice in Source',exact:true}).count(),0);
            await group.getByRole('button',{name:'Expand Functions',exact:true}).click();
            await group.getByRole('button',{name:'Open function add_one in Source',exact:true}).waitFor();
            await group.getByRole('button',{name:'Open function twice in Source',exact:true}).click({button:'right'});
            await page.getByRole('menuitem',{name:'Show function in Source',exact:true}).click();
            assert.equal(await page.getByRole('button',{name:'Source',exact:true}).getAttribute('aria-pressed'),'true');
            assert.equal(await page.evaluate(()=>require('./editorView').EditorView.getCurrentCursorPos().row),story.split('\n').findIndex(line=>line.includes('function twice')));
            await page.getByRole('button',{name:'Visual',exact:true}).click();
            await group.getByRole('button',{name:'Collapse Functions',exact:true}).click();
            const startCard=card('story.ink#start'), routePort=startCard.getByRole('button',{name:'Route choice: Visit market',exact:true});
            await startCard.getByRole('button',{name:'Collapse start',exact:true}).click();
            assert.equal(await startCard.locator('.route-label').first().isVisible(),false);
            await routePort.waitFor({state:'visible'});
            await routePort.click({button:'right'});
            assert.equal(await page.getByRole('menuitemradio',{name:'Connector on right',exact:true}).getAttribute('aria-checked'),'true');
            await page.getByRole('menuitemradio',{name:'Connector on left',exact:true}).click();
            await page.waitForFunction(()=>document.querySelector('.svelte-flow__node[data-id="story.ink#start"] .choice-route .svelte-flow__handle').classList.contains('svelte-flow__handle-left'));
            assert(await routePort.evaluate(el=>{const port=el.getBoundingClientRect(),card=el.closest('article').getBoundingClientRect();return port.x<card.x+card.width/2}));
            await startCard.getByRole('button',{name:'Route choice: Go home',exact:true}).click({button:'right'});
            await page.getByRole('menuitemradio',{name:'Connector on left',exact:true}).click();
            assert.equal(await value(),originalSource,'Collapsing and connector sides must never change source');
            // Let "Go home" settle on the left before aiming at "Visit market".
            await startCard.locator('.svelte-flow__handle-left[aria-label="Route choice: Go home"]').waitFor();await routePort.focus();
            // Chromium on macOS opens this via secondary click, not Shift+F10.
            if (process.platform === 'darwin') await routePort.click({button:'right'});
            else await page.keyboard.press('Shift+F10');
            await page.locator('[role="menu"] :focus').waitFor();await page.keyboard.press('Escape');await page.getByRole('menu',{name:'Story map actions',exact:true}).waitFor({state:'detached'});
            assert.equal(await routePort.evaluate(el=>el===document.activeElement),true);
            await routePort.click({button:'right'});
            await page.getByRole('menuitem',{name:'Change destination…',exact:true}).click();
            await page.getByLabel('Connection destination',{exact:true}).selectOption('story.ink#home');
            await contains('* [Visit market]\n    -> home');
            assert(await startCard.getByRole('button',{name:'Route choice: Go home',exact:true}).evaluate(el=>el.classList.contains('svelte-flow__handle-left')),'Editing an earlier exit must preserve later connector sides');
            await undoSource();await contains('* [Visit market]\n    -> shop');
            await drag(routePort,card('story.ink#home'));await contains('* [Visit market]\n    -> home');await undoSource();await contains('* [Visit market]\n    -> shop');
            if(process.env.INKY_TEST_ARTIFACTS)await page.screenshot({path:path.join(process.env.INKY_TEST_ARTIFACTS,'story-map-collapsed-choice-ports.png')});
            await startCard.locator('header').click({button:'right'});
            await page.getByRole('menuitem',{name:'Expand knot',exact:true}).click();
            await startCard.locator('.route-label').first().waitFor({state:'visible'});
            await routePort.click({button:'right'});await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
            await page.waitForFunction(()=>document.querySelector('.svelte-flow__node[data-id="story.ink#start"] .choice-route .svelte-flow__handle').classList.contains('svelte-flow__handle-right'));
            await page.getByRole('button',{name:'Edit connection to shop',exact:true}).click({button:'right'});
            await page.getByRole('menuitem',{name:'Change destination…',exact:true}).click();await page.keyboard.press('Escape');
            await startCard.locator('header').click({button:'right'});await page.getByRole('button',{name:'Fit',exact:true}).click();
            assert.equal(await page.getByRole('menu',{name:'Story map actions',exact:true}).count(),0);
            await startCard.locator('header').click({button:'right'});
            if(process.env.INKY_TEST_ARTIFACTS){await fs.mkdir(process.env.INKY_TEST_ARTIFACTS,{recursive:true});await page.screenshot({path:path.join(process.env.INKY_TEST_ARTIFACTS,'story-map-context-actions.png')});}
            await page.keyboard.press('Escape');
            await card('market.ink#shop').click();
            assert.equal(await page.getByRole('region',{name:'Story map inspector',exact:true}).isVisible(),false,'A single click selects without opening properties');

            await select('market.ink#shop');
            assert.equal(await page.getByLabel('Section name',{exact:true}).inputValue(),'shop');
            const writingSurface = await page.locator('.text-content-editor').boundingBox();
            const contentEditor = await page.locator('.text-content-editor .cm-editor').boundingBox();
            assert(Math.abs(contentEditor.height - writingSurface.height) < 1, 'CodeMirror must fill its writing surface');
            const inspector = await page.getByRole('region', {name:'Story map inspector',exact:true}).boundingBox();
            const authorContent = await page.locator('.author-content').boundingBox();
            assert.deepEqual(inspector, authorContent, 'Properties belong to the author pane, without a floating window frame');
            for (const group of await page.locator('.inspector-properties .property-group').all()) assert(await group.isVisible());

            const text=page.getByRole('textbox',{name:'Text content',exact:true});
            assert.equal((await text.textContent()).trim(),'The market glows.');assert.equal(await page.locator('#editor').isVisible(),false,'Visual mode must not show the full source editor');
            // Insert as one input: keys typed over 500 ms apart split CodeMirror's history, so one undo would not restore it.
            await text.focus();await page.keyboard.press(modifier+'+a');await page.keyboard.insertText('A blue lantern glows.');await contains('=== shop ===\nA blue lantern glows.\n-> END');
            await page.keyboard.press(modifier+'+z');await contains('The market glows.');
            await page.keyboard.press(modifier+'+Shift+Z');await contains('A blue lantern glows.');
            await select('story.ink#start');await close();
            const canvasUndo = async (redo = false) => {
                await page.waitForFunction(()=>document.activeElement.matches('.svelte-flow__node,#story-map-workspace'));
                await page.keyboard.press(modifier+(redo?'+Shift+Z':'+z'));
            };
            await page.getByRole('button',{name:'Edit connection to shop',exact:true}).click();
            await card('story.ink#home').click();await contains('* [Visit market]\n    -> home');
            assert.equal(await page.getByRole('region',{name:'Story map inspector',exact:true}).isVisible(),false);
            await canvasUndo();await contains('* [Visit market]\n    -> shop');
            await canvasUndo(true);await contains('* [Visit market]\n    -> home');
            await canvasUndo();await contains('* [Visit market]\n    -> shop');

            await page.getByRole('button',{name:'Edit connection to shop',exact:true}).click();
            assert.equal(await page.getByRole('region',{name:'Story map inspector',exact:true}).isVisible(),false,'Connection selection must keep the canvas visible');
            assert.equal(await page.locator('.map-canvas').evaluate(el=>el.inert),false);
            await page.getByLabel('Connection destination',{exact:true}).selectOption('story.ink#home');await contains('* [Visit market]\n    -> home');
            await undoSource();await contains('* [Visit market]\n    -> shop');
            const viewport=await page.locator('.svelte-flow__viewport').getAttribute('style');
            await page.getByRole('button',{name:'Source',exact:true}).click();await selectSourceText('-> shop');await page.keyboard.insertText('-> home');await page.getByRole('button',{name:'Visual',exact:true}).click();
            await page.waitForFunction(()=>[...document.querySelectorAll('.svelte-flow__edge-label button')].filter(el=>el.textContent==='home').length===2);
            assert.equal(await page.locator('.svelte-flow__viewport').getAttribute('style'),viewport);await undoSource();
            await page.getByRole('button',{name:'Edit connection to shop',exact:true}).click();
            const beforeCancelledDrag = await value();
            assert(await page.locator('.svelte-flow__edgeupdater-target').evaluate(el=>{const r=el.getBoundingClientRect();return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('.svelte-flow__edgeupdater-target')}),'The reconnect handle must remain reachable beside quick controls');
            const anchor = await page.locator('.svelte-flow__edgeupdater-target').boundingBox(), canvas = await page.locator('.flow-region').boundingBox();
            await page.mouse.move(anchor.x+anchor.width/2,anchor.y+anchor.height/2);await page.mouse.down();await page.mouse.move(canvas.x+10,canvas.y+10,{steps:12});await page.mouse.up();
            assert.equal(await value(),beforeCancelledDrag,'Canceling a drag must preserve the source');
            await drag(page.locator('.svelte-flow__edgeupdater-target'),card('story.ink#home').locator('.svelte-flow__handle.target'));
            await contains('* [Visit market]\n    -> home');await undoSource();
            await drag(card('story.ink#start').getByRole('button',{name:'Route choice: Visit market',exact:true}),card('story.ink#home'));
            await contains('* [Visit market]\n    -> home');await contains('* [Go home]\n    -> home');await undoSource();
            const beforeStaleDrag = await value(), choicePort = await card('story.ink#start').getByRole('button',{name:'Route choice: Visit market',exact:true}).boundingBox();
            await page.mouse.move(choicePort.x+choicePort.width/2,choicePort.y+choicePort.height/2);await page.mouse.down();await page.mouse.move(choicePort.x+30,choicePort.y+8,{steps:4});
            await page.evaluate(()=>{const doc=require('./inkProject').InkProject.currentProject.activeInkFile.document;doc.dispatch({changes:{from:doc.state.doc.length,insert:'\n// changed during routing\n'}})});
            // Let the external-edit projection refresh while the gesture still owns its old snapshot.
            await page.waitForTimeout(300);
            const target = await card('story.ink#home').locator('.svelte-flow__handle.target').boundingBox();await page.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:10});await page.mouse.up();
            await page.getByRole('alert').filter({hasText:/changed in source/i}).waitFor();
            assert.equal(await value(),beforeStaleDrag+'\n// changed during routing\n');
            await page.keyboard.press('Escape');await canvasUndo();assert.equal(await value(),beforeStaleDrag);

            await drag(card('story.ink#start').locator('.svelte-flow__handle.source[data-handleid="new"]'),card('story.ink#home'));
            assert.equal(await page.getByRole('region',{name:'Story map inspector',exact:true}).isVisible(),false,'Dropping a new connection keeps the diagram visible');
            assert.equal(await page.locator('.map-canvas').evaluate(el=>el.inert),false);
            if(process.env.INKY_TEST_ARTIFACTS) {await fs.mkdir(process.env.INKY_TEST_ARTIFACTS,{recursive:true});await page.screenshot({path:path.join(process.env.INKY_TEST_ARTIFACTS,'canvas-choice-routing.png')});}
            await page.getByLabel('Choice text',{exact:true}).fill('Return home');await page.getByLabel('Choice text',{exact:true}).press('Enter');await contains('* [Return home]\n    -> home');
            const beforeChoiceRoute = await value();
            await card('story.ink#quiet').getByRole('button',{name:'Route choice: Wait a little',exact:true}).click();
            await page.getByLabel('Choice destination',{exact:true}).selectOption('story.ink#home');
            await contains('A quiet moment.\n    -> home\n- Back here.');
            assert.equal(await page.getByRole('region',{name:'Story map inspector',exact:true}).isVisible(),false);
            await canvasUndo();assert.equal(await value(),beforeChoiceRoute);
            await drag(card('story.ink#quiet').getByRole('button',{name:'Route choice: Wait a little',exact:true}),card('story.ink#home'));
            await contains('A quiet moment.\n    -> home\n- Back here.');await canvasUndo();assert.equal(await value(),beforeChoiceRoute);
            const beforeQuickConnect = await value();
            await card('story.ink#start').getByRole('button',{name:'Connect from start',exact:true}).click();
            assert.equal(await page.getByLabel('New connection destination',{exact:true}).inputValue(),'');
            await card('story.ink#home').click();
            assert.equal(await page.getByLabel('New connection destination',{exact:true}).inputValue(),'story.ink#home');
            await page.getByLabel('New connection type',{exact:true}).selectOption('divert');
            await page.getByRole('button',{name:'Add connection',exact:true}).click();
            await page.getByRole('alert').filter({hasText:/section has choices/i}).waitFor();assert.equal(await value(),beforeQuickConnect);
            await page.getByLabel('New connection type',{exact:true}).selectOption('choice');
            await page.getByLabel('Choice text',{exact:true}).fill('Wait here');await page.getByLabel('Choice text',{exact:true}).press('Enter');await contains('* [Wait here]\n    -> home');
            await canvasUndo();assert.equal(await value(),beforeQuickConnect);
            await card('story.ink#start').getByRole('button',{name:'Connect from start',exact:true}).focus();await page.keyboard.press('Enter');
            await page.keyboard.press('Escape');assert.equal(await value(),beforeQuickConnect);
            assert.equal(await page.getByRole('region',{name:'Connection controls',exact:true}).isVisible(),false);

            await page.getByRole('button',{name:'Save',exact:true}).click();await page.waitForFunction(filename=>require('fs').readFileSync(filename,'utf8').includes('* [Return home]'),filename);await close();
            const position=await card('story.ink#start').locator('header').boundingBox();await page.mouse.move(position.x+40,position.y+15);await page.mouse.down();await page.mouse.move(position.x+85,position.y+55,{steps:8});await page.mouse.up();
            const settings=filename.replace('.ink','.settings.json');await page.waitForFunction(settings=>{try{return !!JSON.parse(require('fs').readFileSync(settings,'utf8')).storyMap.positions['story.ink#start']}catch{return false}},settings);
            const saved=JSON.parse(await fs.readFile(settings,'utf8')).storyMap.positions;
            await card('story.ink#home').getByRole('button',{name:'Collapse home',exact:true}).click();
            await card('story.ink#start').getByRole('button',{name:'Route choice: Visit market',exact:true}).click({button:'right'});
            await page.getByRole('menuitemradio',{name:'Connector on left',exact:true}).click();
            await group.getByRole('button',{name:'Expand Functions',exact:true}).click();
            // Source edits debounce compilation; click only the prompt for the latest source.
            await page.waitForFunction(() => require('./inkProject').InkProject.currentProject.files.every(file => !file.compilerVersionDirty) &&
                document.querySelector('#compile-status').textContent === 'Ready' && window.storyMapCompiledId &&
                window.storyMapCompiledId === window.storyMapPromptId &&
                window.jQuery('#player .innerText.active').data('sessionId') === window.storyMapPromptId);
            await page.locator('#player .innerText.active').getByText('Return home',{exact:true}).click();await page.locator('#player .innerText.active').getByText('You are home.',{exact:true}).waitFor();
            await closeElectron(app);app=null;await launch('A blue lantern glows.');
            await card('story.ink#home').getByRole('button',{name:'Expand home',exact:true}).waitFor();
            await card('@functions').getByRole('button',{name:'Open function twice in Source',exact:true}).waitFor();
            assert(await card('story.ink#start').getByRole('button',{name:'Route choice: Visit market',exact:true}).evaluate(el=>el.classList.contains('svelte-flow__handle-left')));
            const transform=await card('story.ink#start').evaluate(el=>el.style.transform);const coordinates=transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/).slice(1).map(Number);
            assert(Math.abs(coordinates[0]-saved['story.ink#start'].x)<0.01&&Math.abs(coordinates[1]-saved['story.ink#start'].y)<0.01);
            await page.getByRole('button',{name:'New knot',exact:true}).click();await page.getByLabel('New knot name',{exact:true}).fill('bonus');await page.getByRole('button',{name:'Create knot',exact:true}).click();await contains('=== bonus ===');
            await page.getByLabel('Section name',{exact:true}).fill('epilogue');await page.getByLabel('Section name',{exact:true}).press('Tab');await contains('=== epilogue ===');
            await page.getByRole('textbox',{name:'Text content',exact:true}).focus();await page.keyboard.press(modifier+'+z');await contains('=== bonus ===');
            assert.equal(await page.getByRole('textbox',{name:'Text content',exact:true}).evaluate(el=>el===document.activeElement),true,'Undo must preserve text editor focus: '+await page.evaluate(()=>document.activeElement.outerHTML.slice(0,300)));
            await page.keyboard.press(modifier+'+Shift+Z');await contains('=== epilogue ===');
            await page.getByRole('button',{name:'Connect…',exact:true}).click();await page.getByLabel('New connection destination',{exact:true}).selectOption('story.ink#home');await page.getByLabel('New connection type',{exact:true}).selectOption('divert');await page.getByRole('button',{name:'Add connection',exact:true}).click();await contains('Write your story here.\n-> home');await select('story.ink#epilogue');
            await page.getByRole('button',{name:'Save',exact:true}).click();await page.waitForFunction(()=>!require('./inkProject').InkProject.currentProject.hasUnsavedChanges);assert.deepEqual(errors,[]);
            if (process.env.INKY_TEST_ARTIFACTS) {
                await fs.mkdir(process.env.INKY_TEST_ARTIFACTS, {recursive:true});
                await page.screenshot({path:path.join(process.env.INKY_TEST_ARTIFACTS,'story-map.png')});
            }
            await page.getByRole('button',{name:'Collapse Files and Outline panel',exact:true}).click();
            await page.getByRole('button',{name:'Collapse Debug and Preview panel',exact:true}).click();
            assert.deepEqual(await page.getByRole('region',{name:'Story map inspector',exact:true}).boundingBox(),await page.locator('.author-content').boundingBox());
            if (process.env.INKY_TEST_ARTIFACTS) await page.screenshot({path:path.join(process.env.INKY_TEST_ARTIFACTS,'story-map-focused.png')});
        }catch(error){if(page&&process.env.INKY_TEST_ARTIFACTS){await fs.mkdir(process.env.INKY_TEST_ARTIFACTS,{recursive:true});await page.screenshot({path:path.join(process.env.INKY_TEST_ARTIFACTS,'story-map-failure.png')});}error.message+='\nRenderer errors: '+errors.join('; ');throw error;}
        finally{if(app)await closeElectron(app,async()=>{for(const window of app.windows())await window.evaluate(()=>{const p=require('./inkProject').InkProject.currentProject;if(p)p.hasUnsavedChanges=false;}).catch(()=>{});});await fs.rm(root,{recursive:true,force:true});}
    });
});
