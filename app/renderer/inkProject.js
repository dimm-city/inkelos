const {ipcRenderer} = require("electron");
const { createSourceRecovery } = require('./sourceRecovery.js');
const path = require("path");
const fs = require("fs");
const _ = require("lodash");
const chokidar = require('chokidar');
const WebTemplates = require('../webTemplates.js');
const ProjectSettings = require('../projectSettings.js');
const i18n = require('./i18n.js');
const { InkMode } = require('./inkLanguage.js');
const { PlayerView } = require('./playerView.js');

const EditorView = require("./editorView.js").EditorView;
const NavView = require("./navView.js").NavView;

const InkFile = require("./inkFile.js").InkFile;
const LiveCompiler = require("./liveCompiler.js").LiveCompiler;

// -----------------------------------------------------------------
// InkProject
// -----------------------------------------------------------------

InkProject.events = {};
InkProject.currentProject = null;

// mainInkFilePath is optional, if creating a brand new untitled project
// Can also be absolute, if loading a project.
function InkProject(mainInkFilePath) {
    this.files = [];
    this.hasUnsavedChanges = false;
    this.unsavedFiles = [];

    // Default ink mode for syntax highlighting. This may be replace if
    // the user has a project settings file that customises the instructionPrefix
    this.inkMode = new InkMode("");

    this.mainInk = null;
    this.mainInk = this.createInkFile(mainInkFilePath || null, isBrandNew = mainInkFilePath === undefined);

    EditorView.setFiles(this.files);
    this.showInkFile(this.mainInk);

    // Wait for all project files to be found before starting first compilation
    this.ready = false;

    // Source files are saved independently; overlapping Save requests are serialized.
    this.saveActive = false;

    this.startFileWatching();
}

InkProject.prototype.createInkFile = function(anyPath, isBrandNew, loadErrorCallback) {
    var inkFile = new InkFile(anyPath || null, this.mainInk, isBrandNew, this.inkMode, {
        fileChanged: () => {
            this.narrationRevision = (this.narrationRevision || 0) + 1;
            if (this.narrationTask) ipcRenderer.send('narration-cancel');
            // When a file is changed its state may change to have unsaved changes,
            // which should be reflected in the sidebar (unsaved files are bold).
            // Newly added INCLUDE lines get the callback includesChanged, below.
            this.refreshIncludes();
            this.refreshUnsavedChanges();
        },

        persistenceChanged: () => this.notifyPersistenceState(),

        diskLoaded: () => {
            this.scheduleBrowserPreview();
            if (this.ready && !this.saveActive) {
                this.narrationRevision = (this.narrationRevision || 0) + 1;
                if (this.narrationTask) ipcRenderer.send('narration-cancel');
                this.generateNarration({ automatic: true }).catch(error => InkProject.events.narrationState?.({ message: error.message, error: true }));
            }
        },

        // Called when InkFile finds an INCUDE line in the contents of the file
        includesChanged: () => {         
            this.refreshIncludes();
            if( inkFile.includes.length > 0  )
                NavView.initialShow();
        },

        loadError: err => {
            if( loadErrorCallback )
                loadErrorCallback(err);
        }


    });

    this.files.push(inkFile);

    this.sortFileList();
    
    return inkFile;
}

InkProject.prototype.addNewInclude = function(newIncludePath, addToMainInk) {

    // Convert new include path to relative if it's not already
    if( path.isAbsolute(newIncludePath) ) {
        assert(this.mainInkFile.projectDir, "Main ink needs to be saved before we start loading includes with absolute paths.");
        newIncludePath = path.relative(this.mainInk.projectDir, newIncludePath);
    }

    // Make sure it doesn't already exist
    var alreadyExists = _.some(this.files, (f) => f.relativePath() == newIncludePath);
    if( alreadyExists ) {
        alert(`${i18n._("Could not create new include file at")} ${newIncludePath} ${i18n._("because it already exists!")}`);
        return null;
    }

    var newIncludeFile = this.createInkFile(newIncludePath || null, isBrandNew = true);

    if( addToMainInk )
        this.mainInk.addIncludeLine(newIncludeFile.relativePath());

    NavView.setFiles(this.mainInk, this.files);
    EditorView.setFiles(this.files);
    return newIncludeFile;
}

// - Load any newly discovered includes
// - Refresh nav hierarchy in sidebar
InkProject.prototype.refreshIncludes = function() {
    if (this.disposed) return;

    var existingRelFilePaths = _.map(_.without(this.files, this.mainInk), f => f.relativePath());

    var relPathsFromINCLUDEs = [];
    var addIncludePathsFromFile = (inkFile) => {
        if( inkFile.includes.length == 0 )
            return;

        inkFile.includes.forEach(incPath => {
            
            // fix include relative path on windows
            // on windows path should be either always stored using the same folder separator (\\ or /).
            // mixing them can create unexpected behaviours.
            incPath = path.format(path.parse(incPath));

            let alreadyDone = relPathsFromINCLUDEs.contains(incPath);

            relPathsFromINCLUDEs.push(incPath);

            var recurseInkFile = this.inkFileWithRelativePath(incPath);
            if( recurseInkFile && !alreadyDone )
                addIncludePathsFromFile(recurseInkFile);
        });
    }
    addIncludePathsFromFile(this.mainInk);

    // Includes that we don't have in this.files yet that are mentioned in other files
    var includeRelPathsToLoad = _.difference(relPathsFromINCLUDEs, existingRelFilePaths)

    // Files that are in this.files that aren't actually mentioned anywhere
    var spareRelFilePaths = _.difference(existingRelFilePaths,  relPathsFromINCLUDEs);

    // Mark files that are spare, so they go in a special category at the bottom
    this.files.forEach(f => {
        f.isSpare = spareRelFilePaths.indexOf(f.relativePath()) != -1;
    });

    // Load up newly mentioned include files, if they exist
    if( this.mainInk.projectDir ) {
        includeRelPathsToLoad.forEach(newIncludeRelPath => {
            let absPath = path.join(this.mainInk.projectDir, newIncludeRelPath);
            fs.stat(absPath, (err, stats) => {
                if (this.disposed) return;
                // If it exists, and double check that it hasn't already been created during the async fs.stat
                if( !!stats && stats.isFile() &&  !_.some(this.files, f => f.relativePath() == newIncludeRelPath) ) {
                    let newFile = this.createInkFile(newIncludeRelPath, isBrandNew = false, err => {
                        alert(`${i18n._("Failed to load ink file:")} ${err}`);
                        this.files.remove(newFile);
                        this.refreshIncludes();
                    });
                }
            });
            
        });

        this.sortFileList();
    }

    NavView.setFiles(this.mainInk, this.files);
    EditorView.setFiles(this.files);
    LiveCompiler.setEdited();
    if( this.fileWatcher ) this.fileWatcher.add(this.files.map(file => file.absolutePath()).filter(Boolean));
}

InkProject.prototype.sortFileList = function() {
    var mainInkFile = this.mainInk;
    this.files.sort(function(a,b) {
        return mainInkFile.includes.indexOf(a.relPath) - mainInkFile.includes.indexOf(b.relPath) 
    } );
}

InkProject.prototype.refreshUnsavedChanges = function() {
    this.unsavedFiles = this.files.filter(file => file.hasUnsavedChanges);
    this.hasUnsavedChanges = this.unsavedFiles.length > 0;
    NavView.setFiles(this.mainInk, this.files);
    ipcRenderer.send("change-mac-dot", this.hasUnsavedChanges);
    this.notifyPersistenceState();
}

InkProject.prototype.notifyPersistenceState = function() {
    if (this.disposed) return;
    const conflict = this.files.find(file => file.externalConflict);
    const failed = this.files.find(file => file.saveState === 'failed');
    const dirty = this.files.some(file => file.hasUnsavedChanges);
    const phase = this.saveActive ? 'saving' : conflict ? 'conflict' : failed ? 'failed' : dirty ? 'dirty' : 'saved';
    if (InkProject.events.persistenceState) InkProject.events.persistenceState({
        filename: this.activeInkFile?.filename() || this.mainInk.filename(), phase, dirty,
        message: failed ? failed.filename() + ': ' + failed.saveError : conflict ? conflict.filename() + ': changed on disk.' : null,
        conflict: conflict ? { filename: conflict.filename(), relativePath: conflict.relativePath(), deleted: conflict.externalConflict.deleted } : null
    });
    this.recovery?.changed();
}

InkProject.prototype.restoreRecovery = function() { return this.recovery?.restore() || Promise.resolve(); }
InkProject.prototype.discardRecovery = function() { return this.recovery?.discard() || Promise.resolve(); }

InkProject.prototype.resolveConflict = async function(action) {
    const file = this.files.find(file => file.externalConflict);
    if (!file || this.disposed) return;
    if (action === 'keep') file.keepLocalChanges();
    else if (action === 'reload') {
        await file.reconcileDisk();
        if (!file.externalConflict) return;
        if (file.externalConflict.content === null) return;
        const content = file.externalConflict.content;
        file.loadGeneration++; file.justLoadedContent = true; file.document.setValue(content, true); file.justLoadedContent = false;
        file.diskContent = content; file.externalConflict = null; file.saveError = null;
        file.hasUnsavedChanges = !file.absolutePath(); file.saveState = file.hasUnsavedChanges ? 'dirty' : 'saved'; file.symbols.parse();
        file.events?.fileChanged();
        if (this.browserPreview) this.browserPreview.conflict = this.files.some(file => !!file.externalConflict);
        this.scheduleBrowserPreview();
    } else throw new Error('Unknown source conflict action.');
    this.refreshUnsavedChanges();
}

InkProject.prototype.startFileWatching = function() {
    if( !this.mainInk.projectDir ) {
        this.ready = true;
        return;
    }

    if( this.fileWatcher )
        this.fileWatcher.close();

    this.fileWatcher = chokidar.watch(this.mainInk.projectDir, {
        disableGlobbing: true
    });

    const isInkFile = fileAbsPath => {
        return fileAbsPath.split(".").pop() == "ink";
    };

    const tryUpdateSettingsFile = fileAbsPath => {
        const mainInkPath = this.mainInk.absolutePath();
        const expectedSettingsPath = ProjectSettings.filename(mainInkPath);
        if( expectedSettingsPath != fileAbsPath ) {
            return false; // not a settings file
        }

        ipcRenderer.send("project-settings-needs-reload", mainInkPath);

        return true; // yes, it was a settings file
    }

    this.fileWatcher.on("add", newlyFoundAbsFilePath => {
        if (this.saveActive) return; // Completion reconciles every source after saving.
        if( tryUpdateSettingsFile(newlyFoundAbsFilePath) ) return;
        if (!isInkFile(newlyFoundAbsFilePath)) { return; }

        var relPath = path.relative(this.mainInk.projectDir, newlyFoundAbsFilePath);
        var existingFile = _.find(this.files, f => f.relativePath() == relPath);
        if( !existingFile ) {
            console.log("Watch found new file - creating it: "+relPath);

            let newFile = this.createInkFile(newlyFoundAbsFilePath, isBrandNew = false, err => {
                alert(`${i18n._("Failed to load ink file:")} ${err}`);
                this.files.remove(newFile);
                this.refreshIncludes();
            });

            // TODO: Find a way to refresh includes without spamming it
            this.refreshIncludes();
        } else {
            console.log("Watch found file but it already existed: "+relPath);
        }
    });

    this.fileWatcher.on("change", async updatedAbsFilePath => {
        if (this.saveActive) return; // Completion reconciles every source after saving.
        if (tryUpdateSettingsFile(updatedAbsFilePath) || !isInkFile(updatedAbsFilePath)) return;
        const relPath = path.relative(this.mainInk.projectDir, updatedAbsFilePath);
        const file = this.files.find(file => file.relativePath() === relPath);
        if (!file) return;
        if (this.activeInkFile === file) EditorView.saveCursorPos();
        await file.reconcileDisk();
        if (this.disposed) return;
        if (this.activeInkFile === file) EditorView.restoreCursorPos();
        this.refreshUnsavedChanges();
        if (this.browserPreview && file.externalConflict) this.browserPreview.conflict = true;
        this.scheduleBrowserPreview();
    });
    this.fileWatcher.on("unlink", removedAbsFilePath => {
        if (this.saveActive) return; // Completion reconciles every source after saving.
        if( tryUpdateSettingsFile(removedAbsFilePath) ) return;
        if (!isInkFile(removedAbsFilePath)) { return; }

        var relPath = path.relative(this.mainInk.projectDir, removedAbsFilePath);
        var inkFile = _.find(this.files, f => f.relativePath() == relPath);
        if( inkFile ) {
            if (!inkFile.hasUnsavedChanges && inkFile !== this.mainInk) this.removeInkFile(inkFile);
            else inkFile.reconcileDisk().then(() => { if (!this.disposed) this.refreshUnsavedChanges(); });
            this.scheduleBrowserPreview();
        }
    });

    this.fileWatcher.on("ready", () => this.ready = true);
}

InkProject.prototype.showInkFile = function(inkFile) {

    if( _.isString(inkFile) )
        inkFile = this.inkFileWithRelativePath(inkFile);

    if( inkFile && inkFile != this.activeInkFile ) {
        if( this.activeInkFile )
            this.activeInkFile.isActive = false;

        this.activeInkFile = inkFile;

        if( this.activeInkFile )
            this.activeInkFile.isActive = true;

        EditorView.showInkFile(inkFile);
        InkProject.events.didSwitchToInkFile(this.activeInkFile);
        this.notifyPersistenceState();
    }
}

InkProject.prototype.save = function(afterSaveCallback) {
    const run = async () => {
        if (this.disposed) return false;
        this.saveActive = true; this.notifyPersistenceState();
        const wasUnsaved = !this.mainInk.projectDir;
        let success = true;
        try {
            for (const file of [this.mainInk, ...this.files.filter(file => file !== this.mainInk)]) {
                try {
                    const saved = await file.save();
                    success = saved && success;
                    if (this.disposed) return false;
                    if (file === this.mainInk) {
                        if (!saved) break;
                        ipcRenderer.send('main-file-saved', this.mainInk.absolutePath());
                        if (wasUnsaved) this.startFileWatching();
                    }
                } catch (error) {
                    success = false; file.saveState = 'failed'; file.saveError = error.message;
                    if (file === this.mainInk) break;
                }
            }
        } finally {
            this.saveActive = false;
            if (!this.disposed) {
                // Watch notifications may be coalesced or arrive while replacing a file.
                for (const file of this.files) if (file.reconcileDisk) await file.reconcileDisk();
                this.refreshUnsavedChanges();
            }
        }
        if (this.disposed) return false;
        success = success && !this.hasUnsavedChanges;
        if (success) {
            InkProject.events.didSave();
            if (this.recovery) await this.recovery.saved();
            if (this.browserPreview) this.browserPreview.conflict = false;
            this.scheduleBrowserPreview();
            if (!this.preparingNarration) this.generateNarration({ automatic: true }).catch(error => InkProject.events.narrationState?.({ message: error.message, error: true }));
        }
        return success;
    };
    const promise = (this.savePromise || Promise.resolve()).then(run);
    this.savePromise = promise;
    promise.finally(() => { if (this.savePromise === promise) this.savePromise = null; });
    if (afterSaveCallback) promise.then(afterSaveCallback);
    return promise;
}

// JSON export suggestions are independent of the saved web-export association.
InkProject.prototype.export = function(exportType, webExport = {}) {
    if( !this.ready ) {
        alert(i18n._('Project not quite fully loaded! Please try exporting again in a couple of seconds...'));
        return;
    }
    const compileId = LiveCompiler.exportJson(exportType != 'json', async (err, compiledJsonTempPath) => {
        if( err ) { alert(`${i18n._('Could not export:')} ${err}`); return; }
        try {
            let target;
            if( exportType == 'web' ) {
                const result = await ipcRenderer.invoke('showOpenDialog', {
                    title: i18n._('Export game to folder'),
                    buttonLabel: i18n._('Export'),
                    defaultPath: webExport.directory || this.mainInk.projectDir,
                    properties: ['openDirectory', 'createDirectory']
                });
                if( result.canceled ) return;
                target = result.filePaths[0];
                const template = webExport.template || null;
                const script = await this.buildForWeb(compileId, target, template);
                await ipcRenderer.invoke('web-export-complete', target, script);
            } else {
                const result = await ipcRenderer.invoke('showSaveDialog', {
                    defaultPath: this.defaultJSONExportPath || (this.mainInk.absolutePath() || 'Untitled.ink').replace(/\.ink$/, '') + '.json',
                    filters: [{ name: i18n._('JSON files'), extensions: ['json'] }]
                });
                if( result.canceled || !result.filePath ) return;
                target = result.filePath;
                await WebTemplates.rejectDestinationSymlink(target);
                await fs.promises.copyFile(compiledJsonTempPath, target);
                this.defaultJSONExportPath = target;
            }
        } catch(error) {
            alert(`${i18n._('Could not export:')} ${error.message}`);
        } finally {
            ipcRenderer.send('release-export', compileId);
        }
    });
}

InkProject.prototype.exportJson = function() {
    this.export('json');
}

InkProject.prototype.exportForWeb = function(webExport) {
    this.export('web', webExport);
}

InkProject.prototype.jsFilename = function() {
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

InkProject.prototype.buildForWeb = function(sessionId, targetDirectory, templateDirectory = null, metadata = null) {
    const tags = this.mainInk.symbols.globalDictionaryStyleTags;
    return ipcRenderer.invoke('build-web-game', {
        sessionId, directory: targetDirectory, template: templateDirectory,
        script: metadata ? metadata.script : this.jsFilename(),
        title: metadata ? metadata.title : (tags && tags.title || path.basename(targetDirectory))
    });
}

// Narration uses its own immutable compilation and host-owned recording batch.
InkProject.prototype.generateNarration = function({ automatic = false } = {}) {
    if (this.narrationTask) { if (automatic) this.narrationAgain = true; return this.narrationTask; }
    const run = async () => {
        const state = await ipcRenderer.invoke('narration-settings');
        if (automatic && (!state.provider.endpoint || state.policy === 'manual')) return;
        const { buildStoryMap } = require('./storyMapModel');
        const files = [this.mainInk, ...this.files.filter(file => file !== this.mainInk)];
        const nodes = buildStoryMap(files).nodes;
        if (automatic && !nodes.some(node => node.narration?.voice || node.textBlocks.some(block => block.paragraphs.some(paragraph => paragraph.voice)))) return;
        if (!automatic) {
            this.preparingNarration = true;
            try {
                require('./inkNarration').ensureNarrationIds(nodes);
                if (!(await this.save())) throw Error('Save the story successfully before recording.');
            } finally { this.preparingNarration = false; }
        }
        if (this.disposed || !this.mainInk.absolutePath() || this.hasUnsavedChanges) return;
        const revision = this.narrationRevision || 0;
        const paths = this.files.map(file => file.absolutePath()).filter(Boolean);
        let sourceRoot = path.dirname(this.mainInk.absolutePath());
        for (const filename of paths) while (!WebTemplates.contains(sourceRoot, filename)) sourceRoot = path.dirname(sourceRoot);
        const updatedFiles = {};
        for (const file of this.files) updatedFiles[path.relative(sourceRoot, file.absolutePath())] = file.getValue();
        let compileId;
        try {
            await new Promise((resolve, reject) => {
                compileId = LiveCompiler.exportJson(true, error => error ? reject(Error(error)) : resolve(), {
                    mainName: path.relative(sourceRoot, this.mainInk.absolutePath()), updatedFiles, isolated: true
                });
            });
            if (this.disposed || revision !== (this.narrationRevision || 0)) return;
            const result = await ipcRenderer.invoke('narration-generate', { sessionId: compileId, automatic });
            if (result && !result.canceled && !result.skipped) this.scheduleBrowserPreview();
            return result;
        } finally { if (compileId) ipcRenderer.send('release-export', compileId); }
    };
    const task = run(); this.narrationTask = task;
    task.finally(() => {
        if (this.narrationTask === task) this.narrationTask = null;
        const again = this.narrationAgain; this.narrationAgain = false;
        if (again && !this.disposed && !this.hasUnsavedChanges) {
            this.generateNarration({ automatic: true }).catch(error => InkProject.events.narrationState?.({ message: error.message, error: true }));
        }
    }).catch(() => {});
    return task;
};

// Save-triggered exports use a private directory and never change publishing preferences.
InkProject.prototype.scheduleBrowserPreview = function() {
    const preview = this.browserPreview;
    if( !preview ) return;
    preview.revision++;
    clearTimeout(preview.timer);
    preview.timer = setTimeout(() => { if( !preview.running ) preview.task = this.buildBrowserPreview(preview); }, 120);
}

InkProject.prototype.buildBrowserPreview = async function(preview) {
    if( this.browserPreview !== preview || preview.running || preview.conflict ) return;
    if (!this.mainInk.absolutePath()) {
        ipcRenderer.send('browser-preview-status', preview.root, 'waiting');
        return;
    }
    if( !this.ready || this.files.some(file => file.isLoading) || this.saveActive ) {
        preview.timer = setTimeout(() => { if( !preview.running ) preview.task = this.buildBrowserPreview(preview); }, 120);
        return;
    }
    preview.running = true;
    ipcRenderer.send('browser-preview-status', preview.root, 'building');
    const revision = preview.revision, template = preview.template;
    const directory = path.join(preview.root, String(revision));
    let compiledPath, compileId;
    try {
        const mainPath = this.mainInk.absolutePath();
        const files = this.files.map(file => file.absolutePath()).filter(Boolean);
        let sourceRoot = path.dirname(mainPath);
        for( const file of files ) while( !WebTemplates.contains(sourceRoot, file) ) sourceRoot = path.dirname(sourceRoot);
        const updatedFiles = {};
        for( const file of files ) {
            try { updatedFiles[path.relative(sourceRoot, file)] = await fs.promises.readFile(file, 'utf8'); }
            catch(error) { if( error.code !== 'ENOENT' ) throw error; }
        }
        const mainName = path.relative(sourceRoot, mainPath);
        const script = this.jsFilename();
        compiledPath = await new Promise((resolve, reject) => {
            compileId = LiveCompiler.exportJson(true,
                (error, file) => error ? reject(new Error(error)) : resolve(file), { mainName, updatedFiles, isolated: true });
        });
        if( this.browserPreview !== preview || revision !== preview.revision ) return;
        const content = JSON.parse((await fs.promises.readFile(compiledPath, 'utf8')).replace(/^\uFEFF/, ''));
        const tags = new (require('inkjs').Story)(content).globalTags || [];
        const title = tags.find(tag => tag.startsWith('title:'));
        await this.buildForWeb(compileId, directory, template,
            { script, title: title ? title.slice(6).trim() : path.basename(mainName, '.ink') });
        if( this.browserPreview !== preview || revision !== preview.revision ) return;
        await ipcRenderer.invoke('browser-preview-publish', preview.root, revision, content, template);
        preview.published = revision;
    } catch(error) {
        if( this.browserPreview === preview && revision === preview.revision )
            ipcRenderer.send('browser-preview-error', preview.root, error.message);
    } finally {
        if( compileId ) ipcRenderer.send('release-export', compileId);
        try {
            if( preview.published !== revision ) await fs.promises.rm(directory, { recursive: true, force: true });
        } catch(error) {
            ipcRenderer.send('browser-preview-error', preview.root, error.message);
        }
        preview.running = false;
        if( this.browserPreview === preview && revision !== preview.revision ) preview.task = this.buildBrowserPreview(preview);
    }
}

InkProject.prototype.tryClose = function() {
    if( this.hasUnsavedChanges ) {
        ipcRenderer.invoke("try-close").then((responseObject) => {
            var response = responseObject.response;
            if( response == 0 ) {
                this.save(success => {
                    if( success ) this.closeImmediate();
                    else ipcRenderer.send('project-cancelled-close');
                });
            }
            
            // Don't save
            else if( response == 1 ) {
                this.discardRecovery().then(() => this.closeImmediate());
            }
            
            // Cancel
            else { 
                ipcRenderer.send("project-cancelled-close");
            }
            })
    }
    // Nothing to save, just exit
    else {
        this.closeImmediate();
    }
}

// Response from the close menu


InkProject.prototype.closeImmediate = function() {
    this.dispose();
    ipcRenderer.send("project-final-close");
}

InkProject.prototype.dispose = function() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.narrationTask) ipcRenderer.send('narration-cancel');
    this.recovery?.dispose();
    if (this.fileWatcher) {
        this.fileWatcher.removeAllListeners();
        this.fileWatcher.close();
    }
    for (const file of this.files) file.dispose();
}

InkProject.prototype.inkFileWithRelativePath = function(relativePath) {
    return _.find(this.files, f => f.relativePath().replace('\\', '/') == relativePath);
}

InkProject.prototype.inkFileWithId = function(id) {
    return _.find(this.files, f => f.id == id);
}

InkProject.prototype.removeInkFile = function(inkFile) {

    if( this.activeInkFile == inkFile )
        this.showInkFile(this.mainInk);

    this.files = this.files.filter(file => file !== inkFile);
    inkFile.dispose();

    NavView.setFiles(this.mainInk, this.files);
    EditorView.setFiles(this.files);
}

InkProject.prototype.findSymbol = function(name, posContext) {

    // Name components
    var nameComps = name.split(".");
    var baseName = nameComps[0];
    var tailNameComps = nameComps.slice(1);

    // Find starting symbol based on the context
    var symbolContext = this.activeInkFile.symbols.symbolAtPos(posContext);

    // Helper function to search downward into a symbol to find a single name
    function findWithinSymbolDeep(withinSymbol, targetName) {
        if( withinSymbol && withinSymbol.innerSymbols ) {
            var foundSym = withinSymbol.innerSymbols[targetName];
            if( foundSym ) {
                return foundSym;
            } else {
                for(var innerSymName in withinSymbol.innerSymbols) {
                    foundSym = findWithinSymbolDeep(withinSymbol.innerSymbols[innerSymName], targetName)
                    if( foundSym )
                        return foundSym;
                }
            }
        }
    }

    // Try searching towards leaves first
    var baseSymbol = findWithinSymbolDeep(symbolContext, baseName);

    // Otherwise, work our way up to a broader and broader scope to
    // find the a symbol that contains the base name we're looking for
    if( !baseSymbol ) {
        while(symbolContext) {
            if( symbolContext.innerSymbols ) {
                var found = symbolContext.innerSymbols[baseName];
                if( found ) {
                    baseSymbol = found;
                    break;
                }
            }
            symbolContext = symbolContext.parent;
        }
    }

    // Finally, try to search within all files scope
    if( !baseSymbol ) {

        // Collect all symbols
        var allSymbols = {};
        for(var i=0; i<this.files.length; i++) {
            var file = this.files[i];
            var fileSymbols = file.symbols.getSymbols();
            var found = fileSymbols[baseName];
            if( found ) {
                baseSymbol = found;
                break;
            }
        }
    }
    
    if( !baseSymbol ) {
        console.log("Failed to find base symbol: "+baseName);
        return null;
    }

    // Resolve the rest of the path
    var symbol = baseSymbol;
    for(var i=0; i<tailNameComps.length; i++) {
        var tailComp = tailNameComps[i];
        var tailSymbol = findWithinSymbolDeep(symbol, tailComp);
        if( !tailSymbol ) {
            console.log("Failed to find complete path due to not finding: "+tailComp);
            return symbol;
        }
        
        symbol = tailSymbol;
    }

    console.log("Found "+symbol.name);
    return symbol;
}


InkProject.prototype.refreshProjectSettings = function(newProjectSettings) {
    if( this.instructionPrefix != newProjectSettings.instructionPrefix ) {
        this.instructionPrefix = newProjectSettings.instructionPrefix;

        PlayerView.setInstructionPrefix(this.instructionPrefix);
        
        // Refresh the InkMode, which affects syntax highlighting.
        // This allows users to customise the "instructionPrefix", which
        // is the game-specific convension to use something like ">>> CAMERA: Wide angle"
        this.inkMode = new InkMode(this.instructionPrefix);

        for(let inkFile of this.files) {
            inkFile.setInkMode(this.inkMode);
        }
    }
}


InkProject.setEvents = function(e) {
    InkProject.events = e;
}

InkProject.startNew = function() {
    InkProject.setProject(new InkProject());
}

InkProject.loadProject = function(mainInkPath) {
    InkProject.setProject(new InkProject(mainInkPath));
}

InkProject.setProject = function(project) {
    if (InkProject.currentProject && InkProject.currentProject !== project) InkProject.currentProject.dispose();
    InkProject.currentProject = project;
    InkProject.events.newProject(project);
    project.notifyPersistenceState?.();
    if (project.mainInk) {
        project.recovery = createSourceRecovery(project, ipcRenderer, {
            available: value => InkProject.events.recoveryAvailable?.(value),
            error: message => InkProject.events.recoveryError?.(message)
        });
        project.recovery.start();
    }
}

ipcRenderer.on("set-project-main-ink-filepath", (event, filePath) => {
    InkProject.loadProject(filePath);
});

ipcRenderer.on("open-main-ink", (event) => {
    if( InkProject.currentProject ) {
        InkProject.currentProject.showInkFile(InkProject.currentProject.mainInk);
    }
});

ipcRenderer.on("project-new-include", () => {
    if( InkProject.currentProject ) {
        NavView.show();
        NavView.showAddIncludeForm();
    }
});

ipcRenderer.on("project-save", (event) => {
    if( InkProject.currentProject ) {
        InkProject.currentProject.save();
    }
});

ipcRenderer.on("project-export", (event) => {
    if( InkProject.currentProject ) {
        InkProject.currentProject.exportJson();
    }
});

ipcRenderer.on("project-export-for-web", (event, webExport) => {
    if( InkProject.currentProject ) {
        InkProject.currentProject.exportForWeb(webExport);
    }
});

ipcRenderer.on('narration-status', (_event, state) => InkProject.events.narrationState?.(state));

ipcRenderer.on('browser-preview-start', async (event, options) => {
    const project = InkProject.currentProject;
    if( !project ) return;
    const preview = { ...options, revision: 0, running: false };
    project.browserPreview = preview;
    if (project.mainInk.absolutePath()) project.scheduleBrowserPreview();
    else ipcRenderer.send('browser-preview-status', preview.root, 'waiting');
});

ipcRenderer.on('browser-preview-stop', async (event, root) => {
    const project = InkProject.currentProject;
    const preview = project?.browserPreview;
    if( preview && preview.root === root ) {
        clearTimeout(preview.timer);
        project.browserPreview = null;
        await preview.task;
    }
    ipcRenderer.send('browser-preview-stopped', root);
});

ipcRenderer.on('browser-preview-template', (event, template) => {
    const project = InkProject.currentProject;
    if( project && project.browserPreview ) {
        project.browserPreview.template = template || null;
        project.scheduleBrowserPreview();
    }
});

ipcRenderer.on("project-tryClose", (event) => {
    if( InkProject.currentProject ) {
        InkProject.currentProject.tryClose();
    }
});

ipcRenderer.on("project-settings-changed", (event, settings) => {
    if( InkProject.currentProject ) {
        InkProject.currentProject.refreshProjectSettings(settings);
    }
});


exports.InkProject = InkProject;
