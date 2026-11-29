const path = require('path');

// The project owns the buffers. This connector only snapshots/restores plaintext
// and asks the host to keep records; it never writes source files.
function createSourceRecovery(project, ipc, events, { delay = 250, schedule = setTimeout, cancel = clearTimeout } = {}) {
    let ready = false, disposed = false, record = null, changedBeforeReady = false, revision = 0, timer = null;
    const request = (action, extra = {}) => ipc.invoke('source-recovery', { action, projectPath: project.mainInk.absolutePath(), ...extra });
    const report = error => { if (!disposed) events.error(error ? error.message : null); };
    function announce() {
        if (!disposed) events.available(record ? {
            timestamp: record.timestamp, fileCount: record.files.length,
            projectName: record.projectPath ? path.basename(record.projectPath) : 'Untitled story'
        } : null);
    }
    function changed() {
        cancel(timer); timer = null;
        if (disposed) return;
        if (!ready) { changedBeforeReady = true; return; }
        if (record || project.saveActive) return;
        timer = schedule(publishSnapshot, delay);
    }
    function publishSnapshot() {
        timer = null;
        if (disposed || record || project.saveActive) return;
        const files = project.files.filter(file => file.hasUnsavedChanges).map(file => ({
            main: file === project.mainInk, path: file.absolutePath(), relativePath: file.relativePath(),
            text: file.getValue(), diskContent: file.diskContent,
            selection: { anchor: file.document.state.selection.main.anchor, head: file.document.state.selection.main.head }
        }));
        if (!files.length) {
            request('discard').then(() => report(null), report);
            return;
        }
        const current = ++revision;
        request('update', { snapshot: { files, activePath: project.activeInkFile.relativePath() } })
            .then(() => { if (current === revision) report(null); }, report);
    }
    return {
        async start() {
            try { record = await request('read'); if (!disposed && record) announce(); }
            catch (error) { report(error); }
            finally { ready = true; if (changedBeforeReady) changed(); }
        },
        changed,
        async saved() {
            cancel(timer); timer = null;
            if (disposed || record) return;
            try { await request('discard'); report(null); } catch (error) { report(error); }
        },
        async restore() {
            if (!record || disposed) return;
            const restoring = record;
            for (const entry of restoring.files) {
                let file = entry.main ? project.mainInk : project.files.find(file => file.relativePath() === entry.relativePath);
                if (!file) file = project.createInkFile(entry.path || entry.relativePath, true);
                await file.reconcileDisk();
                if (disposed) return;
                const currentDisk = file.externalConflict ? file.externalConflict.content : file.diskContent;
                file.loadGeneration++; file.justLoadedContent = true; file.isLoading = false;
                file.document.setValue(entry.text, true); file.justLoadedContent = false;
                const length = file.document.state.doc.length;
                file.document.dispatch({ selection: { anchor: Math.min(entry.selection.anchor, length), head: Math.min(entry.selection.head, length) } });
                file.diskContent = entry.diskContent; file.hasUnsavedChanges = true; file.saveError = null;
                file.externalConflict = currentDisk !== entry.diskContent ? { content: currentDisk, deleted: currentDisk === null } : null;
                file.saveState = file.externalConflict ? 'conflict' : 'dirty';
                file.symbols.parse(); file.events?.fileChanged(); file.notifyPersistence();
            }
            project.showInkFile(restoring.activePath);
            record = null; announce(); project.refreshUnsavedChanges(); changed();
        },
        async discard() {
            cancel(timer); timer = null;
            try { await request('discard'); record = null; announce(); report(null); changed(); }
            catch (error) { report(error); }
        },
        dispose() { disposed = true; cancel(timer); timer = null; }
    };
}
module.exports = { createSourceRecovery };
