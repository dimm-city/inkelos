// When closing a window or the app stalls, print what the app is doing, then
// keep waiting so the test fails exactly as before. Traps the rare Windows
// teardown hang, which has not been reproduced locally.
const STALL_MS = 10000;
const settle = (promise, ms = 3000) => Promise.race([Promise.resolve(promise).catch(error => ({ error: error.message })),
    new Promise(resolve => setTimeout(resolve, ms, 'no answer within ' + ms + ' ms'))]);

// Keeps the last IPC messages in the main process; installed before each close so the close handshake is recorded.
const recordIpc = app => settle(app.evaluate(({ ipcMain, webContents }) => {
    if (global.closeStallIpc) return;
    const log = global.closeStallIpc = [], note = (way, channel) => { log.push(new Date().toISOString() + ' ' + way + ' ' + channel); log.splice(0, log.length - 20); };
    const emit = ipcMain.emit;
    ipcMain.emit = function(channel, ...args) { note('renderer->main', channel); return emit.call(this, channel, ...args); };
    const contents = webContents.getAllWebContents()[0], proto = contents && Object.getPrototypeOf(contents), send = proto?.send;
    if (send) proto.send = function(channel, ...args) { note('main->renderer', channel); return send.call(this, channel, ...args); };
}));

const snapshot = async app => ({
    main: await settle(app.evaluate(({ BrowserWindow }) => ({
        windows: BrowserWindow.getAllWindows().map(window => ({ id: window.id, title: window.getTitle(), destroyed: window.isDestroyed(),
            visible: window.isVisible(), crashed: window.webContents.isCrashed(), loading: window.webContents.isLoading() })),
        handles: process.getActiveResourcesInfo(), ipc: global.closeStallIpc }))),
    renderers: await Promise.all(app.windows().map(page => settle(page.evaluate(() => {
        let project = null;
        try { project = require('./inkProject.js').InkProject.currentProject; } catch { /* not a project window */ }
        const watcher = project?.fileWatcher;
        return { page: location.pathname.split('/').pop(), handles: process.getActiveResourcesInfo(), project: project && {
            disposed: !!project.disposed, unsaved: project.hasUnsavedChanges, saving: !!project.saveActive, narration: !!project.narrationTask,
            preview: !!project.browserPreview, watcher: watcher && { closed: watcher.closed, folders: Object.keys(watcher.getWatched()).length } } };
    }))))
});

async function trapCloseStall(app, close, stallMs = STALL_MS) {
    await recordIpc(app);
    const done = Promise.resolve().then(close);
    let timer;
    const stalled = await Promise.race([done.then(() => false, () => false), new Promise(resolve => { timer = setTimeout(resolve, stallMs, true); })]);
    clearTimeout(timer);
    if (stalled) console.log('[close stall] no close after ' + stallMs + ' ms: ' + JSON.stringify(await snapshot(app)));
    return done;
}

const closeWindow = (app, window) => trapCloseStall(app, async () => {
    const closed = window.waitForEvent('close');
    await (await app.browserWindow(window)).evaluate(window => window.close());
    await closed;
});
module.exports = { trapCloseStall, closeWindow };
