const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const yauzl = require('yauzl');
const { writeAtomic } = require('./project-files.cjs');

async function zipFiles(filename) {
    return new Promise((resolve, reject) => yauzl.open(filename, { lazyEntries: true }, (error, zip) => {
        if (error) return reject(error);
        const names = [];
        zip.on('error', reject); zip.on('end', () => resolve(names));
        zip.on('entry', entry => { names.push(entry.fileName); zip.readEntry(); }); zip.readEntry();
    }));
}

async function exportOptionsWorkflow({ app, page, projectDir, menu, show, setValue, save }) {
    const calls = [], bytes = Buffer.alloc(46);
    bytes.write('RIFF'); bytes.writeUInt32LE(38, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(24000, 24);
    bytes.writeUInt32LE(48000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(2, 40);
    const server = http.createServer(async (req, res) => {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        calls.push(JSON.parse(Buffer.concat(chunks))); res.writeHead(200, { 'Content-Type': 'audio/wav' }); res.end(bytes);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        await show('chapter.ink'); await setValue('=== clinic ===\nThe lamp is lit.\nBring the supplies. # voice: sadie\n-> END\n');
        await show('story.ink'); await setValue('# voice: samantha\nINCLUDE chapter.ink\n-> clinic\n'); await save();
        await page.locator('#story-settings').click();
        const settings = page.locator('.story-settings');
        const narration = settings.getByRole('checkbox', { name: /^Update narration before exporting/ });
        const zipped = settings.getByRole('checkbox', { name: /^Save export as ZIP/ });
        assert.equal(await narration.isChecked(), false); assert.equal(await zipped.isChecked(), false);
        await settings.getByLabel('Narration update policy').selectOption('manual');
        await settings.getByLabel('Speech endpoint', { exact: true }).fill('http://127.0.0.1:' + server.address().port + '/speech');
        await settings.getByLabel('Speech model', { exact: true }).fill('export-test');
        await settings.getByLabel('Remember API key securely on this computer').uncheck();
        await settings.getByRole('button', { name: 'Save connection', exact: true }).click();
        await settings.getByText('Speech connection saved on this computer.', { exact: true }).waitFor();
        await narration.check(); await zipped.check();
        await page.waitForFunction(file => { const v = JSON.parse(require('fs').readFileSync(file)).webExport; return v.generateNarration && v.zip; }, path.join(projectDir, 'story.settings.json'));
        // Reload the persisted project preferences, including explicit true flags.
        await page.evaluate(main => require('electron').ipcRenderer.send('project-settings-needs-reload', main), path.join(projectDir, 'story.ink'));
        assert(await narration.isChecked()); assert(await zipped.isChecked());
        const archive = path.join(projectDir, 'game.zip');
        await app.evaluate(({ dialog }, archive) => {
            global.inkyTestPicker = { canceled: false, filePath: archive }; global.exportCompletions = 0;
            dialog.showMessageBox = async (_win, options) => {
                if (options.message === 'Game exported') { global.exportCompletions++; console.log('test-export-complete'); }
                return { response: 0 };
            };
        }, archive);
        const exportGame = async () => {
            const before = await app.evaluate(() => global.exportCompletions);
            const done = app.waitForEvent('console', { predicate: message => message.text() === 'test-export-complete' });
            await menu('Export for web...');
            await done;
            assert.equal(await app.evaluate(() => global.exportCompletions), before + 1);
        };
        await exportGame();
        assert.deepEqual(calls.map(call => [call.input, call.voice]), [['The lamp is lit.', 'samantha'], ['Bring the supplies.', 'sadie']]);
        const names = await zipFiles(archive);
        assert(names.includes('index.html')); assert(names.includes('ink.js')); assert(names.includes('story.js'));
        assert(names.includes('story-assets.json')); assert(names.filter(name => name.startsWith('audio/')).length === 2);
        assert(!names.some(name => /\.ink$|\.narration\.json$|\.settings\.json$|\.env$/.test(name)));
        await exportGame(); assert.equal(calls.length, 2, 'Unchanged export must reuse clips');
        await settings.getByRole('button', { name: '← Back to editor', exact: true }).click();
        await show('chapter.ink');
        await setValue((await page.evaluate(() => require('./editorView').EditorView.getValue())).replace('The lamp is lit.', 'The radio is silent.'));
        await exportGame(); assert.equal(calls.length, 3); assert.equal(calls.at(-1).input, 'The radio is silent.');
        const clips = await fs.readdir(path.join(projectDir, 'audio')); await fs.unlink(path.join(projectDir, 'audio', clips[0]));
        await exportGame(); assert.equal(calls.length, 4, 'A missing recording must be generated again');
        await page.locator('#story-settings').click(); await narration.uncheck(); await zipped.uncheck();
        const output = path.join(projectDir, 'folder'); await fs.mkdir(output);
        await app.evaluate((_, directory) => { global.inkyTestPicker = { canceled: false, filePaths: [directory] }; }, output);
        await menu('Export for web...'); await page.waitForFunction(folder => require('fs').existsSync(folder + '/index.html'), output);
        assert.equal(calls.length, 4);
        const saved = JSON.parse(await fs.readFile(path.join(projectDir, 'story.settings.json'))).webExport;
        assert.equal(saved.zip, false); assert.equal(saved.generateNarration, false);
    } finally { await new Promise(resolve => server.close(resolve)); }
};

async function siteDataWorkflow({ app, page, projectDir, menu, setValue, webAction }) {
        await fs.mkdir(path.join(projectDir, 'media'));
        await fs.writeFile(path.join(projectDir, 'media/public.txt'), 'copied as-is');
        const settings = path.join(projectDir, 'story.settings.json');
        await writeAtomic(settings, JSON.stringify({ extra: 42, webExport: { template: '/unavailable-template', includeTemplate: false, include: ['media/**'] } }));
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
        await writeAtomic(settings, JSON.stringify(saved));
        await page.evaluate(filename => require('electron').ipcRenderer.send('project-settings-needs-reload', filename), path.join(projectDir, 'story.ink'));
        await page.waitForFunction(() => document.querySelector('.web-template').textContent.includes('Classic'));
        await setValue('Updated story content.\n-> END\n');
        await webAction('.web-export', 'Export for web...');
        await page.waitForFunction(directory => require('fs').existsSync(directory + '/index.html'), output);
        assert.notDeepEqual(await fs.readFile(path.join(output, 'story.js')), data, 'Every export updates compiled data');
        assert.equal(await fs.readFile(path.join(output, 'media/public.txt'), 'utf8'), 'copied as-is', 'An empty include list preserves destination assets');
}

module.exports = { exportOptionsWorkflow, siteDataWorkflow };
