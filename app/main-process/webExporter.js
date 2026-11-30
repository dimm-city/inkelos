const fs = require('fs');
const path = require('path');
const WebTemplates = require('../webTemplates.js');
const { resolveStoryImages, copyStoryImages } = require('./storyImages');

// The renderer names a compiler session, never a file for the host to read.
function registerWebExportHandlers(ipcMain, { windows, compiler, translate = value => value }) {
    function projectExport(event, request) {
        const win = windows.withWebContents(event.sender);
        if( !win || !event.senderFrame || event.senderFrame !== event.sender.mainFrame ) {
            throw new Error('The export must originate from a project window.');
        }
        if( !request || typeof request.sessionId !== 'string' ) throw new Error('Invalid compiler export session.');
        return { win, jsonFilePath: compiler.getExportArtifact(request.sessionId, event.sender) };
    }
    function absoluteDestination(destination) {
        if( typeof destination !== 'string' || !path.isAbsolute(destination) ) throw new Error('Choose an absolute export destination.');
        return path.resolve(destination);
    }
    async function writeStory(jsonFilePath, target) {
        const jsonContent = await fs.promises.readFile(jsonFilePath, 'utf8');
        await fs.promises.writeFile(target, `var storyContent = ${jsonContent};`, 'utf8');
    }

    ipcMain.handle('update-web-story', async (event, request) => {
        const { jsonFilePath } = projectExport(event, request);
        const target = absoluteDestination(request.target);
        if( !(await fs.promises.lstat(target)).isFile() ) {
            throw new Error(translate('Choose an existing, regular story script file.'));
        }
        await writeStory(jsonFilePath, target);
    });

    ipcMain.handle('build-web-game', async (event, request) => {
        const { win, jsonFilePath } = projectExport(event, request);
        const directory = absoluteDestination(request.directory);
        if( win.mainInkAbsPath && WebTemplates.contains(directory, win.mainInkAbsPath) ) {
            throw new Error(translate('Create or select a separate output folder, such as a web subfolder. The export folder must not contain your Ink source.'));
        }
        let template = path.join(__dirname, '../../templates/classic');
        if( request.template ) {
            try { template = await WebTemplates.validateDirectory(request.template); }
            catch(error) {
                throw new Error(translate('The web template is unavailable. Choose its folder again or select Classic (built-in).') + '\n' + error.message);
            }
        }
        const script = request.template ? 'story.js' : request.script;
        if( typeof script !== 'string' || !script.endsWith('.js') || /[\\/]/.test(script) || path.basename(script) !== script ) {
            throw new Error('Choose a script filename within the export folder.');
        }
        const title = typeof request.title === 'string' ? request.title : path.basename(directory);
        const html = (await fs.promises.readFile(path.join(template, 'index.html'), 'utf8'))
            .replace(/##STORY TITLE##/g, () => title)
            .replace(/##JAVASCRIPT FILENAME##/g, () => script);

        const content = JSON.parse((await fs.promises.readFile(jsonFilePath, 'utf8')).replace(/^\uFEFF/, ''));
        const images = await resolveStoryImages(content, win.mainInkAbsPath && path.dirname(win.mainInkAbsPath), template);
        await WebTemplates.copyDirectory(template, directory, [script, 'ink.js', 'index.html']);
        await copyStoryImages(images, directory);
        await writeStory(jsonFilePath, path.join(directory, script));
        await fs.promises.copyFile(require.resolve('inkjs'), path.join(directory, 'ink.js'));
        await fs.promises.writeFile(path.join(directory, 'index.html'), html, 'utf8');
        return script;
    });
}

module.exports = { registerWebExportHandlers };
