// Editors that save in place truncate and then write; a change is reported once the size is stable.
const WATCH_OPTIONS = {
    disableGlobbing: true,
    awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 25 },
    ignored: file => /(^|[/\\])\.narration-stage-/.test(file)
};

const reconciling = new Set();

// Reloads a file changed outside the app. `view` is given when the file is open in the editor; its cursor is
// saved only by the first change, because a second save while a reload is pending would record a half-loaded document.
async function reconcileExternal(file, view) {
    if (view && !reconciling.has(file)) view.saveCursorPos();
    reconciling.add(file);
    try { await file.reconcileDisk(); } finally { reconciling.delete(file); }
}

module.exports = { WATCH_OPTIONS, reconcileExternal };
