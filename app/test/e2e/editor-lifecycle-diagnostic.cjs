const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron } = require('playwright-core');
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const sourceRoot = path.resolve(__dirname, '../../..');
const output = process.env.INKY_TEST_ARTIFACTS || path.join(os.tmpdir(), 'inkelos-editor-diagnostic');
(async () => {
    await fs.mkdir(output, { recursive: true });
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-editor-lifecycle-')), records = [], breaks = [];
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(sourceRoot, 'app/main-process/main.js'), ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []), '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')], env, chromiumSandbox: true });
    try {
        const initial = await app.firstWindow(); await initial.waitForFunction(() => document.querySelector('.cm-content'));
        await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
        for (let index = 0; index < 24; index++) {
            const folder = path.join(root, 'project-' + index); await fs.mkdir(folder);
            const main = '# title: Diagnostic\nINCLUDE chapter.ink\n-> start\n=== start ===\nA lantern glows.\n-> END\n';
            await fs.writeFile(path.join(folder, 'story.ink'), main); await fs.writeFile(path.join(folder, 'chapter.ink'), '=== shop ===\nCoins.\n+ [Count]\n  -> shop\n* [Leave]\n  -> END\n');
            const opened = app.waitForEvent('window');
            await app.evaluate(({ dialog, Menu }, file) => { dialog.showOpenDialogSync = () => [file]; setImmediate(() => Menu.getApplicationMenu().items.find(item => item.label.replace('&', '') === 'File').submenu.items.find(item => item.label === 'Open...').click()); }, path.join(folder, 'story.ink'));
            const page = await opened;
            await page.waitForFunction(file => require('./inkProject').InkProject.currentProject?.ready && require('./inkProject').InkProject.currentProject.mainInk.absolutePath() === file, path.join(folder, 'story.ink'));
            await (await app.browserWindow(page)).evaluate(win => win.focus());
            if (index < 12) {
                const session = await page.context().newCDPSession(page);
                await session.send('DOM.enable'); await session.send('Debugger.enable');
                session.on('Debugger.paused', async event => { breaks.push({ index, reason: event.reason, frames: event.callFrames.map(frame => ({ name: frame.functionName, url: frame.url, location: frame.location })) }); await fs.writeFile(path.join(output, 'breaks.json'), JSON.stringify(breaks, null, 2)); await session.send('Debugger.resume').catch(() => {}); });
                const { root } = await session.send('DOM.getDocument', { depth: 0 });
                const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#editor .cm-editor' });
                if (nodeId) await session.send('DOMDebugger.setDOMBreakpoint', { nodeId, type: 'node-removed' });
            }
            async function snapshot(stage) {
                const state = await page.evaluate(() => {
                    const project = require('./inkProject').InkProject.currentProject, view = project.activeInkFile.document.view;
                    return { present: !!document.querySelector('#editor .cm-editor'), connected: view?.dom.isConnected, ownerMatches: view?.dom.ownerDocument === document, destroyed: view?.destroyed, parent: view?.dom.parentElement?.outerHTML?.slice(0, 250), focused: document.activeElement?.outerHTML?.slice(0, 180), value: project.activeInkFile.getValue().slice(0, 200) };
                });
                records.push({ index, stage, ...state }); await fs.writeFile(path.join(output, 'lifecycle.json'), JSON.stringify(records, null, 2));
                if (!state.present) { await page.screenshot({ path: path.join(output, 'missing-editor.png') }); throw new Error('Missing source editor: ' + JSON.stringify(records.at(-1))); }
            }
            await snapshot('ready');
            await page.evaluate(() => require('./editorView').EditorView.gotoLine(5)); await snapshot('go');
            await page.keyboard.type(' Changed.'); await snapshot('type');
            await page.keyboard.press(modifier + '+z'); await snapshot('undo');
            await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y'); await snapshot('redo');
            await page.keyboard.press(modifier + '+z');
            await page.evaluate(() => { require('./inkProject').InkProject.currentProject.showInkFile('chapter.ink'); require('./editorView').EditorView.gotoLine(2); }); await snapshot('include');
            await page.keyboard.press('Control+Alt+ArrowDown'); await snapshot('multicursor');
            await page.keyboard.type('X'); await snapshot('multicursor type');
            await page.getByRole('button', { name: 'Visual', exact: true }).click();
            await page.getByRole('button', { name: 'Source', exact: true }).click(); await snapshot('visual/source');
            await page.evaluate(() => { require('./inkProject').InkProject.currentProject.hasUnsavedChanges = false; });
            await page.close(); console.log('Source lifecycle iteration ' + index + ' passed');
        }
    } finally { await app.close(); await fs.rm(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
