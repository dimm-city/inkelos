const fs = require('fs');

/** Native menus and renderer controls invoke the same project operations. */
function createWebActions({ windows, app, dialog, refreshMenus, exists = fs.existsSync, translate = value => value }) {
    async function previewAction(win, operation) {
        if (!win) return;
        try { await operation(win); }
        catch (error) { dialog.showErrorBox(translate('Browser preview failed'), error.message); }
        refreshMenus();
    }
    const actions = {
        chooseWebTemplate(win = windows.focused()) {
            if (!win) return;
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
                case 'selectPreviewMode': return actions.selectPreviewMode(value, win);
                case 'openBrowserPreview': return actions.openBrowserPreview(win);
                default: throw new Error('Unknown web action.');
            }
        }
    };
    return actions;
}

module.exports = { createWebActions };
