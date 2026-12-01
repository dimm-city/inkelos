const fs = require('fs');
const path = require('path');
const WebTemplates = require('../webTemplates');

// Publishing shares one renderer workflow for folder and ZIP destinations.
module.exports = function createProjectExports({ ipc, compiler, translate, notify }) {
    const methods = {};
    // JSON export suggestions are independent of the saved web-export association.
    methods.export = async function(exportType, webExport = {}) {
        if( !this.ready ) {
            notify(translate('Project not quite fully loaded! Please try exporting again in a couple of seconds...'));
            return;
        }
        let target;
        try {
            if (exportType === 'web') {
                const result = webExport.zip ? await ipc.invoke('showSaveDialog', {
                    title: translate('Export game as ZIP'),
                    defaultPath: (this.mainInk.absolutePath() || 'Untitled.ink').replace(/\.ink$/, '') + '.zip',
                    filters: [{ name: translate('ZIP files'), extensions: ['zip'] }]
                }) : await ipc.invoke('showOpenDialog', {
                    title: translate('Export game to folder'), buttonLabel: translate('Export'),
                    defaultPath: webExport.directory || this.mainInk.projectDir,
                    properties: ['openDirectory', 'createDirectory']
                });
                if (result.canceled) return;
                target = webExport.zip ? result.filePath : result.filePaths[0];
                if (!target) return;
                if (webExport.generateNarration) {
                    if (this.narrationTask) await this.narrationTask;
                    await this.prepareNarration();
                }
            }
        } catch (error) { notify(`${translate('Could not export:')} ${error.message}`); return; }
        const narrationRevision = this.narrationRevision;
        const compileId = compiler.exportJson(exportType != 'json', async (err, compiledJsonTempPath) => {
            if( err ) { notify(`${translate('Could not export:')} ${err}`); return; }
            try {
                if (webExport.generateNarration && this.narrationRevision !== narrationRevision) throw Error('The story changed. Export again to record its latest text.');
                if( exportType == 'web' ) {
                    const template = webExport.template || null;
                    const building = this.buildForWeb(compileId, target, template, null, webExport.zip);
                    const script = await (webExport.generateNarration ? this.trackNarrationTask(building) : building);
                    await ipc.invoke('web-export-complete', target, script, !!webExport.zip);
                } else {
                    const result = await ipc.invoke('showSaveDialog', {
                        defaultPath: this.defaultJSONExportPath || (this.mainInk.absolutePath() || 'Untitled.ink').replace(/\.ink$/, '') + '.json',
                        filters: [{ name: translate('JSON files'), extensions: ['json'] }]
                    });
                    if( result.canceled || !result.filePath ) return;
                    target = result.filePath;
                    await WebTemplates.rejectDestinationSymlink(target);
                    await fs.promises.copyFile(compiledJsonTempPath, target);
                    this.defaultJSONExportPath = target;
                }
            } catch(error) {
                notify(`${translate('Could not export:')} ${error.message}`);
            } finally {
                ipc.send('release-export', compileId);
            }
        });
    }

    methods.exportJson = function() {
        this.export('json');
    }

    methods.exportForWeb = function(webExport) {
        this.export('web', webExport);
    }

    methods.jsFilename = function() {
        // Derive story content js file from root ink filename
        // Remove .ink extension if it's ".ink"
        var mainInkRootName = this.mainInk.filename();
        if( path.extname(mainInkRootName) == ".ink" )
            mainInkRootName = path.basename(mainInkRootName, ".ink");
        var jsContentFilename = mainInkRootName+".js";

        // Avoid naming collision with our own main.js
        // (if user chose "main.ink" for their root ink)
        if( jsContentFilename == "main.js" ) {
            jsContentFilename = "story.js";
        }

        return jsContentFilename;
    }

    methods.buildForWeb = function(sessionId, targetDirectory, templateDirectory = null, metadata = null, archive = false) {
        const tags = this.mainInk.symbols.globalDictionaryStyleTags;
        return ipc.invoke('build-web-game', {
            sessionId, directory: archive ? undefined : targetDirectory, archive: archive ? targetDirectory : undefined, template: templateDirectory,
            script: metadata ? metadata.script : this.jsFilename(),
            title: metadata ? metadata.title : (tags && tags.title || path.basename(targetDirectory))
        });
    }

    return methods;
};
