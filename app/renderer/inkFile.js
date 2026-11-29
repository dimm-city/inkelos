const path = require("path");
const fs = require("fs");
const assert = require("assert");

const {ipcRenderer} = require("electron")

const InkFileSymbols = require("./inkFileSymbols.js").InkFileSymbols;

const { InkDocument } = require("./inkDocument.js");

var fileIdCounter = 0;

// -----------------------------------------------------------------
// InkFile
// -----------------------------------------------------------------

// anyPath can be relative or absolute
function InkFile(anyPath, mainInkFile, isBrandNew, inkMode, events) {
    
    this.id = fileIdCounter++;
    this.disposed = false;
    this.loadGeneration = 0;
    this.saveState = isBrandNew ? "dirty" : "saved";
    this.saveError = null;
    this.externalConflict = null;
    this.inkMode = inkMode;

    // Default filename if creating a new file, and passed null to constructor
    anyPath = anyPath || "Untitled.ink";

    this.mainInkFile = mainInkFile;

    // Obtain relative path by looking at main ink file
    if( path.isAbsolute(anyPath) ) {
        if( this.isMain() ) {
            this.relPath = path.basename(anyPath);
            this.projectDir = path.dirname(anyPath);
        } else {
            assert(this.mainInkFile.projectDir, "Main ink needs to be saved before we start loading includes with absolute paths.");
            this.relPath = path.relative(this.mainInkFile.projectDir, anyPath);
        }
    } 

    // Already relative
    else {
        this.relPath = anyPath;
    }

    this.events = events;

    // Create new Inky files with a comment already embedded placeholder comment.
    // This is a temporary solution to prevent the "INCLUDE x" blank file destructive deletion
    // issue, where saving automatically created blank files prevented properly saving and
    // removed Included files without warning the user.
    var initialContent = "";
    if( mainInkFile == null ) {
        initialContent = "Once upon a time...\n\n"
            + " * There were two choices.\n"
            + " * There were four lines of content.\n\n"
            + "- They lived happily ever after.\n"
            + "    -> END\n"
    }
    this.document = new InkDocument(initialContent, inkMode);

    this.includes = [];

    // Temporarily set after fs.readFile completes so
    // we don't get a double fileChanged callback before
    // we're ready for it.
    // TODO: Verify this is true - can we simplify?
    this.justLoadedContent = false;

    // Flag to detect files that have data that hasn't been saved 
    // out into the compiler's temporary directory that needs to stay
    // in sync with the (potentially unsaved) editor version.
    this.compilerVersionDirty = true;
    this.diskContent = null;

    this.symbols = new InkFileSymbols(this, {
        includesChanged: (includes) => {
            this.includes = includes.slice();
            this.events.includesChanged();
        }
    });

    // Assume it's new by default. We then attempt to load below
    // to check for sure
    this.hasUnsavedChanges = isBrandNew;
    this.isLoading = !isBrandNew;

    // If it has an absolute path, we expect it to exist on disk
    this.tryLoadFromDisk(err => {
        if( err ) {
            this.hasUnsavedChanges = true;
            this.events.loadError(err);
        } else {
            this.hasUnsavedChanges = false;
            this.isLoading = false;
        }
    });
    
    this.stopObservingDocument = this.document.onChange(() => {
        this.hasUnsavedChanges = true;
        if (this.saveState !== "saving" && !this.externalConflict) this.saveState = "dirty";
        this.notifyPersistence();
        this.compilerVersionDirty = true;
        
        if( !this.justLoadedContent ) 
            this.events.fileChanged();
    });

}

InkFile.prototype.isMain = function() {
    return this.mainInkFile == null;
}

InkFile.prototype.filename = function() {
    return path.basename(this.relPath);
}

// 20/09/2016 - Now using relative paths internally.
InkFile.prototype.relativePath = function() {
    return this.relPath;
}

InkFile.prototype.absolutePath = function() {
    var mainInk = this.isMain() ? this : this.mainInkFile;

    // Unsaved - can't get absolute path?
    if( !mainInk.projectDir )
        return null;
    
    // Normal case: combine the project directory with the file's relative path.
    return path.join(mainInk.projectDir, this.relPath);
}

InkFile.prototype.getValue = function() {
    return this.document.getValue();
}

InkFile.prototype.dispose = function() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopObservingDocument();
    this.symbols.dispose();
    this.document.dispose();
}

InkFile.prototype.setValue = function(text) {
    this.document.setValue(text);
}

InkFile.prototype.getLine = function(row) {
    return this.document.getLine(row);
}

InkFile.prototype.notifyPersistence = function() {
    if (this.events.persistenceChanged) this.events.persistenceChanged();
}

InkFile.prototype.save = function(afterSaveCallback) {
    const operation = async () => {
        if (this.disposed) return false;
        const content = this.getValue();
        this.saveState = 'saving'; this.saveError = null; this.notifyPersistence();
        let result;
        try {
            result = await ipcRenderer.invoke('save-source', {
                projectPath: (this.isMain() ? this : this.mainInkFile).absolutePath(),
                path: this.pendingSavePath || this.absolutePath(), content, expectedDiskContent: this.diskContent
            });
        } catch (error) { result = { status: 'failed', message: error.message }; }
        if (this.disposed) return false;
        if (!this.absolutePath() && result.path) this.pendingSavePath = result.path;
        if (result.status === 'saved') {
            if (!this.absolutePath()) {
                this.relPath = path.basename(result.path); this.projectDir = path.dirname(result.path);
            }
            this.pendingSavePath = null;
            this.diskContent = content;
            this.hasUnsavedChanges = this.getValue() !== content;
            this.externalConflict = null; this.saveError = null;
            this.saveState = this.hasUnsavedChanges ? 'dirty' : 'saved';
        } else if (result.status === 'conflict') {
            this.externalConflict = { content: result.diskContent, deleted: result.diskContent === null };
            this.saveState = 'conflict'; this.saveError = result.message;
        } else {
            this.saveState = result.status === 'canceled' ? 'dirty' : 'failed';
            this.saveError = result.status === 'canceled' ? null : result.message;
        }
        this.notifyPersistence();
        return result.status === 'saved';
    };
    const promise = this.savingPromise ? this.savingPromise.then(operation) : operation();
    this.savingPromise = promise;
    promise.finally(() => { if (this.savingPromise === promise) this.savingPromise = null; });
    if (afterSaveCallback) promise.then(afterSaveCallback);
    return promise;
}

InkFile.prototype.keepLocalChanges = function() {
    if (!this.externalConflict) return;
    this.diskContent = this.externalConflict.content;
    this.externalConflict = null; this.saveError = null;
    this.hasUnsavedChanges = true; this.saveState = 'dirty'; this.notifyPersistence();
}

InkFile.prototype.reconcileDisk = async function() {
    if (!this.pendingSavePath && !this.absolutePath()) return;
    const generation = ++this.loadGeneration;
    const content = await fs.promises.readFile(this.pendingSavePath || this.absolutePath(), 'utf8').then(value => value.replace(/^\uFEFF/, ''), error => {
        if (error.code === 'ENOENT') return null;
        this.saveError = error.message; this.saveState = 'failed'; this.notifyPersistence(); return undefined;
    });
    if (this.disposed || generation !== this.loadGeneration || content === undefined) return;
    if (content === this.diskContent) return;
    if (content === this.getValue()) {
        this.diskContent = content; this.hasUnsavedChanges = false; this.externalConflict = null; this.saveState = 'saved';
    } else if (this.hasUnsavedChanges || this.saveState === 'saving' || content === null) {
        this.hasUnsavedChanges = true;
        this.externalConflict = { content, deleted: content === null }; this.saveState = 'conflict';
    } else {
        this.diskContent = content; this.justLoadedContent = true;
        this.document.setValue(content, true); this.justLoadedContent = false;
        this.hasUnsavedChanges = false; this.saveState = 'saved'; this.symbols.parse();
        this.events.fileChanged(); if (this.events.diskLoaded) this.events.diskLoaded();
    }
    this.notifyPersistence();
}

InkFile.prototype.tryLoadFromDisk = function(loadCallback) {

    // Simplify code below by using a fallback
    loadCallback = loadCallback || (err => {});

    var absPath = this.absolutePath();
    if( !absPath ) {
        loadCallback("File doesn't yet have a project directory");
        return;
    }

    const generation = ++this.loadGeneration;
    const bufferBeforeRead = this.getValue();
    fs.stat(absPath, (err, stats) => {
        if (this.disposed || generation !== this.loadGeneration) return;
        if( err || !stats.isFile() ) { 
            loadCallback(err ? err.message : "ink file not found");
            return;
        }

        fs.readFile(absPath, 'utf8', (err, data) => {
            if (this.disposed || generation !== this.loadGeneration) return;
            if( err ) {
                console.error("Failed to load include at: "+absPath);
                loadCallback(err.message);
                return;
            }

            // Strip any BOM
            // https://en.wikipedia.org/wiki/Byte_order_mark
            data = data.replace(/^\uFEFF/, '');
            if (this.hasUnsavedChanges && this.getValue() !== bufferBeforeRead) {
                loadCallback(null);
                this.isLoading = false; this.hasUnsavedChanges = true;
                this.externalConflict = { content: data, deleted: false }; this.saveState = 'conflict';
                this.notifyPersistence(); return;
            }
            this.diskContent = data;

            if( !this.isLoading && data === this.getValue() ) { loadCallback(null); return; }

            // Success - fire this callback before other callbacks 
            // like document change get fired
            loadCallback(null);

            // Temporarily set justLoadedContent to true so that
            // we don't get a double fileChanged callback before
            // we're ready for it.
            // TODO: Verify this is true - can we simplify?
            this.justLoadedContent = true;

            this.document.setValue(data, true);
            this.hasUnsavedChanges = false;
            this.saveState = "saved"; this.notifyPersistence();
            this.events.fileChanged();

            // Force immediate symbol re-parse (rather than the lazy scheduling)
            // in the newly loaded state so that we gather the includes and
            // project structure ASAP.
            this.symbols.parse();

            this.justLoadedContent = false;
            if( this.events.diskLoaded ) this.events.diskLoaded();
        });

    });
}

InkFile.prototype.addIncludeLine = function(relativePath) {

    // Normally we allow the InkFileSymbols class to do this,
    // but by the time it gets round to doing parsing, it'll be too late.
    this.includes.push(relativePath);
    this.events.includesChanged();

    // Insert the include text itself
    var includeText = "INCLUDE "+relativePath+"\n";
    var lastIncludeRow = this.symbols.getLastIncludeRow();
    if( lastIncludeRow == -1 ) {
        this.document.dispatch({ changes: { from: 0, insert: includeText } });
    } else {
        this.document.dispatch({ changes: { from: this.document.state.doc.line(lastIncludeRow + 1).to, insert: "\n" + includeText } });
    }
}

InkFile.prototype.setInkMode = function(newInkMode)
{
    this.inkMode = newInkMode;

    this.document.setMode(newInkMode);
}

exports.InkFile = InkFile;
