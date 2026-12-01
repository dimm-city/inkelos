const fs = require('fs');
const path = require('path');
const { installBundledTemplates } = require('../webTemplates.js');

/** Native menus and renderer controls invoke the same project operations. */
function createWebActions({ windows, app, dialog, refreshMenus, exists = fs.existsSync, translate = value => value,
    installTemplates = library => installBundledTemplates(path.join(__dirname, '../../templates'), library) }) {
    let installation;
    async function previewAction(win, operation) {
        if (!win) return;
        try { await operation(win); }
        catch (error) { dialog.showErrorBox(translate('Browser preview failed'), error.message); }
        refreshMenus();
    }
    const actions = {
        async chooseWebTemplate(win = windows.focused()) {
            if (!win) return;
            try { await (installation ||= installTemplates(windows.templatesDirectory())); }
            catch (error) {
                installation = null;
                dialog.showErrorBox(translate('Could not install bundled web templates'), error.message);
            }
            if (win.browserWindow.isDestroyed?.()) return;
            const downloads = app.getPath('downloads');
            win.browserWindow.webContents.send('choose-web-template', {
                library: windows.templatesDirectory(),
                selected: win.webExport.template || null,
                sourceDirectory: exists(downloads) ? downloads : app.getPath('home')
            });
        },
        exportForWeb(win = windows.focused()) {
            if (win) return win.exportForWeb();
        },
        async selectPreviewMode(mode, win = windows.focused()) {
            if (mode !== 'debug' && mode !== 'web') throw new Error('Unknown preview mode.');
            return previewAction(win, project => project.selectPreviewMode(mode));
        },
        async openBrowserPreview(win = windows.focused()) {
            return previewAction(win, project => project.openBrowserPreview());
        },
        async fromRenderer(event, action, value) {
            const win = windows.withWebContents(event.sender);
            if (!win || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
                throw new Error('The action must originate from a project window.');
            }
            // Deliberately explicit: this is not a generic method/IPC dispatcher.
            switch (action) {
                case 'chooseWebTemplate': return actions.chooseWebTemplate(win);
                case 'exportForWeb': return actions.exportForWeb(win);
                case 'setIncludeMedia': return win.setIncludeMedia(value);
                case 'setExportOption': return win.setExportOption(value);
                case 'selectPreviewMode': return actions.selectPreviewMode(value, win);
                case 'openBrowserPreview': return actions.openBrowserPreview(win);
                default: throw new Error('Unknown web action.');
            }
        }
    };
    return actions;
}

module.exports = { createWebActions };
