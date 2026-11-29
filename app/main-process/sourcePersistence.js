const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const withoutBOM = value => value.replace(/^\uFEFF/, '');

async function sourceTarget(destination, io) {
    try { return await io.realpath(destination); }
    catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const stat = await io.lstat(destination).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (stat?.isSymbolicLink()) return sourceTarget(path.resolve(path.dirname(destination), await io.readlink(destination)), io);
        return destination;
    }
}

// Replace each source independently. Source symlinks keep pointing at their target.
async function saveSource(request, io = fs.promises) {
    const destination = request.path;
    let temporary;
    try {
        let target = await sourceTarget(destination, io), before = null, mode;
        try {
            const stat = await io.stat(target);
            if (!stat.isFile()) throw new Error('The source destination is not a regular file.');
            mode = stat.mode & 0o7777;
            await io.access(target, fs.constants.W_OK);
            before = await io.readFile(target, 'utf8');
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        const current = before === null ? null : withoutBOM(before);
        if (current !== request.expectedDiskContent && current !== request.content) {
            return { status: 'conflict', path: destination, diskContent: current, message: 'This file changed on disk. Choose which edits to keep.' };
        }
        if (current === request.content) return { status: 'saved', path: destination, diskContent: request.content };
        await io.mkdir(path.dirname(target), { recursive: true });
        temporary = path.join(path.dirname(target), '.' + path.basename(target) + '.inky-' + randomUUID());
        const content = (before?.startsWith('\uFEFF') ? '\uFEFF' : '') + request.content;
        await io.writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', ...(mode === undefined ? {} : { mode }) });
        if (mode !== undefined) await io.chmod(temporary, mode);
        // Reconcile a disk edit that happened during staging, before replacement.
        const latest = await io.readFile(target, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (await sourceTarget(destination, io) !== target) return { status: 'conflict', path: destination, diskContent: await io.readFile(destination, 'utf8').then(withoutBOM).catch(error => { if (error.code === 'ENOENT') return null; throw error; }), message: 'The source symlink changed while saving.' };
        if (latest !== before) return { status: 'conflict', path: destination, diskContent: latest === null ? null : withoutBOM(latest), message: 'This file changed on disk while saving.' };
        await io.rename(temporary, target);
        temporary = null;
        return { status: 'saved', path: destination, diskContent: request.content };
    } catch (error) {
        return { status: 'failed', path: destination, message: error.message };
    } finally {
        if (temporary) await io.unlink(temporary).catch(() => {});
    }
}

function registerSourcePersistenceHandlers(ipcMain, { windows, dialog, io = fs.promises }) {
    const writes = new Map();
    ipcMain.handle('save-source', async (event, request) => {
        const win = windows.withWebContents(event.sender);
        if (!win || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Source saves must originate from a project main frame.');
        if (!request || typeof request.content !== 'string' || !(request.expectedDiskContent === null || typeof request.expectedDiskContent === 'string') ||
            (request.projectPath || null) !== (win.mainInkAbsPath || null)) throw new Error('Invalid source save for this project.');
        let destination = request.path;
        if (destination === null) {
            const result = await dialog.showSaveDialog(win.browserWindow, { filters: [
                { name: 'Ink files', extensions: ['ink'] }, { name: 'Text files', extensions: ['txt'] }
            ] });
            if (result.canceled || !result.filePath) return { status: 'canceled' };
            destination = result.filePath;
        }
        if (typeof destination !== 'string' || !path.isAbsolute(destination)) throw new Error('Choose an absolute source filename.');
        const target = await sourceTarget(destination, io);
        const write = (writes.get(target) || Promise.resolve()).then(() => saveSource({ ...request, path: destination }, io));
        writes.set(target, write);
        try { return await write; }
        finally { if (writes.get(target) === write) writes.delete(target); }
    });
}
module.exports = { saveSource, registerSourcePersistenceHandlers };
