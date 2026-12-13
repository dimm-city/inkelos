const ProjectSettings = require('../projectSettings');
const path = require('path');

// Project-owned export preferences use the existing atomic settings writer.
module.exports = function createWebSettings({ dialog, translate }) {
    const methods = {};
    methods.refreshWebState = function() {
        if (this.browserWindow.isDestroyed?.()) return;
        const options = ProjectSettings.webExport({ webExport: this.webExport }, this.mainInkAbsPath || 'Untitled.ink');
        this.browserWindow.webContents.send('web-state', {
            templateName: this.webExport.template ? path.basename(this.webExport.template) : translate('Classic (built-in)'),
            directory: this.webExport.directory || null,
            includeMedia: options.include.includes('media/**'),
            generateNarration: options.generateNarration,
            zip: options.zip,
            previewEnabled: !!this.browserPreview,
            previewMode: this.previewMode || 'debug',
            previewUrl: this.browserPreview?.build ? this.browserPreview.url : null,
            previewStatus: this.browserPreview?.error ? 'error' : (this.browserPreview?.status || (this.browserPreview ? 'waiting' : 'off')),
            previewError: this.browserPreview?.error || null,
            templateRestarted: !!this.browserPreview?.templateRestarted
        });
    }

    methods.persistWebExport = function() {
        if( !this.mainInkAbsPath || !Object.keys(this.webExport).length ) {
            this.refreshWebState();
            return;
        }
        try {
            this.settings = ProjectSettings.writeWebExport(this.mainInkAbsPath, this.webExport);
            this.unsavedWebExport = null;
        } catch(error) {
            this.unsavedWebExport = { ...this.webExport };
            // A message box leaves main running; the blocking error box froze it until someone clicked OK.
            dialog.showMessageBox(this.browserWindow, { type: 'error', message: translate('Project settings not saved'),
                detail: translate('Web export settings are active for this session, but could not be saved.') + '\n' + error.message });
        }
        this.refreshWebState();
    }

    methods.setIncludeMedia = function(include) {
        if (typeof include !== 'boolean') throw new Error('Include story media must be a boolean.');
        const options = ProjectSettings.webExport({ webExport: this.webExport }, this.mainInkAbsPath || 'Untitled.ink');
        this.webExport.include = options.include.filter(pattern => pattern !== 'media/**');
        if (include) this.webExport.include.push('media/**');
        this.persistWebExport();
    };

    methods.setExportOption = function({ key, value } = {}) {
        if (!['generateNarration', 'zip'].includes(key) || typeof value !== 'boolean') throw new Error('Choose a valid export option and boolean value.');
        this.webExport[key] = value;
        this.persistWebExport();
    };

    return methods;
};
