// Teardown for the Electron e2e tests. Every call into the app is bounded, and when closing a window or the
// app stalls, it prints what the app is doing, then keeps waiting so the test fails exactly as before.
const STALL_MS = 10000;
async function settle(promise, ms = 3000) {
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(resolve, ms, 'no answer within ' + ms + ' ms'); });
    try { return await Promise.race([Promise.resolve(promise).catch(error => ({ error: error.message })), late]); }
    finally { clearTimeout(timer); }
}

// Keeps the last 20 IPC messages (both directions together) in the main process, without the constant i18n
// lookups; installed before each close so the close handshake is recorded. invoke/handle calls are not recorded.
const recordIpc = app => settle(app.evaluate(({ ipcMain, webContents }) => {
    if (global.closeStallIpc) return;
    const log = global.closeStallIpc = [], note = (way, channel) => { if (channel === 'i18n._') return; log.push(new Date().toISOString() + ' ' + way + ' ' + channel); log.splice(0, log.length - 20); };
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

const discardEdits = page => settle(page.evaluate(() => {
    const project = require('./inkProject.js').InkProject.currentProject;
    if (project) project.hasUnsavedChanges = false;
}));

async function closeProjectWindow(app, window) {
    if (!window || window.isClosed()) return;
    await discardEdits(window);
    await trapCloseStall(app, async () => {
        const closed = window.waitForEvent('close');
        await (await app.browserWindow(window)).evaluate(window => window.close());
        await closed;
    });
}

async function closeApp(app) {
    for (const window of app.windows()) await discardEdits(window);
    await trapCloseStall(app, () => app.close());
}

// dialog.showErrorBox blocks the main process until someone clicks OK, so the tests replace it with a recorder.
const recordErrorBoxes = app => app.evaluate(({ dialog }) => {
    global.inkyTestErrorBoxes = [];
    dialog.showErrorBox = (title, message) => global.inkyTestErrorBoxes.push(title + ': ' + message);
});
const takeErrorBoxes = app => settle(app.evaluate(() => global.inkyTestErrorBoxes.splice(0)));
module.exports = { closeProjectWindow, closeApp, recordErrorBoxes, takeErrorBoxes };
