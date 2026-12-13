const { dialog } = require('electron');
const i18n = require('./i18n/i18n.js');
const ProjectSettings = require('../projectSettings.js');

// A watcher can report the settings file while its writer has it half written or locked, so read it again a
// few times before reporting. The report is a message box that leaves main running: the blocking error box
// froze main while the renderer waited on it. A failure more than a second after the last one starts afresh.
function settingsReadError(win, rootInkFilePath, error) {
    const now = Date.now(), retries = now - (win.settingsFailedAt || 0) > 1000 ? 0 : win.settingsRetries;
    clearTimeout(win.settingsRetry);
    win.settingsFailedAt = now;
    win.settingsRetries = retries + 1;
    if( retries < 3 ) {
        win.settingsRetry = setTimeout(() => win.browserWindow.isDestroyed() || win.refreshProjectSettings(rootInkFilePath), 200);
        return;
    }
    dialog.showMessageBox(win.browserWindow, { type: 'error', message: i18n._('Project Settings Error'),
        detail: ProjectSettings.filename(rootInkFilePath) + '\n' + error.message });
}
module.exports = { settingsReadError };
