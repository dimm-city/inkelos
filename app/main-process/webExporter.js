const fs = require('fs');
const path = require('path');
const WebTemplates = require('../webTemplates.js');
const ProjectSettings = require('../projectSettings');
const { resolveStoryImages, copyStoryImages: copyFiles } = require('./storyImages');
const { zipDirectory } = require('./exportZip');

// The renderer names a compiler session, never a file for the host to read.
function registerWebExportHandlers(ipcMain, { windows, compiler, generateNarration, translate = value => value }) {
    function projectExport(event, request) {
        const win = windows.withWebContents(event.sender);
        if( !win || !event.senderFrame || event.senderFrame !== event.sender.mainFrame ) {
            throw new Error('The export must originate from a project window.');
        }
        if (!request) throw new Error('Invalid export request.');
        const options = ProjectSettings.webExport({ webExport: win.webExport }, win.mainInkAbsPath || 'Untitled.ink');
        const preview = !!(win.browserPreview?.root && typeof request.directory === 'string' && WebTemplates.contains(win.browserPreview.root, path.resolve(request.directory)));
        if (preview) options.includeTemplate = true;
        if (typeof request.sessionId !== 'string') throw new Error('Invalid compiler export session.');
        return { win, options, preview, jsonFilePath: compiler.getExportArtifact(request.sessionId, event.sender) };
    }
    function absoluteDestination(destination) {
        if( typeof destination !== 'string' || !path.isAbsolute(destination) ) throw new Error('Choose an absolute export destination.');
        return path.resolve(destination);
    }
    async function writeStory(jsonFilePath, target) {
        const jsonContent = await fs.promises.readFile(jsonFilePath, 'utf8');
        await fs.promises.writeFile(target, `var storyContent = ${jsonContent};`, 'utf8');
    }
    async function exportTemplate(options, directory) {
        if (!options.includeTemplate || !directory) return path.join(__dirname, '../../templates/classic');
        try { return await WebTemplates.validateDirectory(directory); }
        catch (error) {
            throw new Error(translate('The web template is unavailable. Choose its folder again or select Classic (built-in).') + '\n' + error.message);
        }
    }
    async function recordForExport(event, request, { win, options, preview }) {
        if (preview || !options.generateNarration) return;
        const result = await generateNarration(event, { sessionId: request.sessionId });
        if (result?.canceled || result?.skipped) throw new Error('Narration was not completed. Export canceled.');
        // First-time recording adds its audio/bindings copy patterns.
        options.include = ProjectSettings.webExport({ webExport: win.webExport }, win.mainInkAbsPath).include;
    }

    ipcMain.handle('build-web-game', async (event, request) => {
        const project = projectExport(event, request);
        const { options, preview } = project;
        const archive = options.zip && !preview ? absoluteDestination(request.archive) : null;
        if (archive && !archive.toLowerCase().endsWith('.zip')) throw new Error('Choose a ZIP filename for the export.');
        const directory = archive ? await fs.promises.mkdtemp(path.join(require('os').tmpdir(), 'inkelos-export-')) : absoluteDestination(request.directory);
        try {
            return await buildGame(event, request, project, directory, archive);
        } finally {
            if (archive) await fs.promises.rm(directory, { recursive: true, force: true });
        }
    });

    async function buildGame(event, request, project, directory, archive) {
        const { win, jsonFilePath, options, preview } = project;
        if( win.mainInkAbsPath && WebTemplates.contains(directory, win.mainInkAbsPath) ) {
            throw new Error(translate('Create or select a separate output folder, such as a web subfolder. The export folder must not contain your Ink source.'));
        }
        const template = await exportTemplate(options, request.template);
        const script = options.includeTemplate ? (request.template ? 'story.js' : request.script) : (options.script || 'story.js');
        if( typeof script !== 'string' || !script.endsWith('.js') || /[\\/]/.test(script) || path.basename(script) !== script ) {
            throw new Error('Choose a script filename within the export folder.');
        }
        const title = typeof request.title === 'string' ? request.title : path.basename(directory);
        const html = options.includeTemplate && (await fs.promises.readFile(path.join(template, 'index.html'), 'utf8'))
            .replace(/##STORY TITLE##/g, () => title)
            .replace(/##JAVASCRIPT FILENAME##/g, () => script);

        await recordForExport(event, request, project);

        const source = win.mainInkAbsPath && path.dirname(win.mainInkAbsPath);
        // Exclude an existing ZIP inside the project from its own copy globs.
        const files = await WebTemplates.includeFiles(source, directory, options.include, archive || directory);
        if (preview) {
            const content = JSON.parse((await fs.promises.readFile(jsonFilePath, 'utf8')).replace(/^\uFEFF/, ''));
            files.push(...await resolveStoryImages(content, source, template));
        }
        await WebTemplates.rejectDestinationSymlink(path.join(directory, script));
        if (options.includeTemplate) await WebTemplates.copyDirectory(template, directory, [script, 'ink.js', 'index.html']);
        await copyFiles(files, directory);
        await fs.promises.mkdir(directory, { recursive: true });
        await writeStory(jsonFilePath, path.join(directory, script));
        if (options.includeTemplate) {
            await fs.promises.copyFile(require.resolve('inkjs'), path.join(directory, 'ink.js'));
            await fs.promises.writeFile(path.join(directory, 'index.html'), html, 'utf8');
        }
        if (archive) await zipDirectory(directory, archive);
        return script;
    }
}

module.exports = { registerWebExportHandlers };
