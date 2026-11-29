const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

// One host-owned record per window. Records contain plaintext buffers, not editor/runtime internals.
class RecoveryStore {
    constructor(directory, { delay = 500, io = fs.promises } = {}) {
        this.directory = directory; this.delay = delay; this.io = io;
        this.owners = new Map(); this.claims = new Map();
    }
    state(owner, projectPath) {
        if (!this.owners.has(owner)) {
            const state = { id: randomUUID(), projectPath, pending: null, timer: null, waiters: [], writing: Promise.resolve() };
            this.owners.set(owner, state); this.claims.set(state.id, owner);
        }
        return this.owners.get(owner);
    }
    async read(owner, projectPath) {
        const previous = this.owners.get(owner);
        try { await this.flush(owner); }
        finally {
            if (previous && previous.projectPath !== projectPath) {
                this.claims.delete(previous.id); this.owners.delete(owner);
            }
        }
        const state = this.state(owner, projectPath);
        const names = await this.io.readdir(this.directory).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
        const records = []; let corruption = null;
        for (const name of names.filter(name => name.endsWith('.json'))) {
            let record;
            try {
                record = JSON.parse(await this.io.readFile(path.join(this.directory, name), 'utf8'));
                validateSnapshot(record);
                if (record.version !== 1 || typeof record.id !== 'string' || name !== record.id + '.json') throw new Error('invalid record');
            } catch (error) { corruption ||= new Error('A recovery snapshot is corrupt: ' + name + '. ' + error.message); continue; }
            if (record.projectPath === projectPath && (!this.claims.has(record.id) || this.claims.get(record.id) === owner)) records.push(record);
        }
        // Recheck after all asynchronous reads; choosing and claiming are synchronous.
        const record = records.sort((a, b) => b.timestamp - a.timestamp).find(record => !this.claims.has(record.id) || this.claims.get(record.id) === owner);
        if (!record) { if (corruption) throw corruption; return null; }
        this.claims.delete(state.id); state.id = record.id; this.claims.set(record.id, owner);
        return record;
    }
    update(owner, snapshot) {
        validateSnapshot(snapshot);
        const state = this.state(owner, snapshot.projectPath);
        state.projectPath = snapshot.projectPath;
        state.pending = snapshot; clearTimeout(state.timer);
        const result = new Promise((resolve, reject) => state.waiters.push({ resolve, reject }));
        state.timer = setTimeout(() => { this.flush(owner).catch(() => {}); }, this.delay);
        return result;
    }
    async flush(owner) {
        const state = this.owners.get(owner);
        if (!state) return;
        clearTimeout(state.timer); state.timer = null;
        if (!state.pending) return state.writing;
        const snapshot = state.pending, waiters = state.waiters.splice(0); state.pending = null;
        state.writing = state.writing.catch(() => {}).then(async () => {
            await this.io.mkdir(this.directory, { recursive: true, mode: 0o700 });
            const temporary = path.join(this.directory, state.id + '.' + randomUUID() + '.tmp');
            const record = { ...snapshot, version: 1, id: state.id, timestamp: Date.now() };
            try {
                await this.io.writeFile(temporary, JSON.stringify(record), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
                await this.io.rename(temporary, path.join(this.directory, state.id + '.json'));
            } finally { await this.io.unlink(temporary).catch(() => {}); }
        });
        try { await state.writing; for (const waiter of waiters) waiter.resolve(); }
        catch (error) { for (const waiter of waiters) waiter.reject(error); throw error; }
    }
    async discard(owner) {
        const state = this.owners.get(owner);
        if (!state) return;
        clearTimeout(state.timer); state.timer = null; state.pending = null;
        for (const waiter of state.waiters.splice(0)) waiter.resolve();
        await state.writing.catch(() => {});
        await this.io.unlink(path.join(this.directory, state.id + '.json')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    async release(owner) {
        const state = this.owners.get(owner); if (!state) return;
        try { await this.flush(owner); } finally { this.claims.delete(state.id); this.owners.delete(owner); }
    }
}
function validateSnapshot(snapshot) {
    if (!snapshot || !(snapshot.projectPath === null || (typeof snapshot.projectPath === 'string' && path.isAbsolute(snapshot.projectPath))) ||
        !Array.isArray(snapshot.files) || snapshot.files.some(file => !file || typeof file.text !== 'string' || typeof file.relativePath !== 'string' ||
            !(file.path === null || (typeof file.path === 'string' && path.isAbsolute(file.path))) || !(file.diskContent === null || typeof file.diskContent === 'string') ||
            !file.selection || !Number.isInteger(file.selection.anchor) || !Number.isInteger(file.selection.head) || file.selection.anchor < 0 || file.selection.head < 0)) {
        throw new Error('Invalid source recovery snapshot.');
    }
}
function registerRecoveryHandlers(ipcMain, { windows, directory, delay }) {
    const store = new RecoveryStore(directory, { delay });
    const observed = new WeakSet();
    ipcMain.handle('source-recovery', async (event, request) => {
        const win = windows.withWebContents(event.sender);
        if (!win || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Recovery must originate from a project main frame.');
        if (!request || request.id !== undefined || (request.projectPath || null) !== (win.mainInkAbsPath || null)) throw new Error('Invalid recovery request for this project.');
        const owner = event.sender;
        if (!observed.has(owner) && owner.once) {
            observed.add(owner);
            const release = () => { store.release(owner).catch(error => console.error('Recovery snapshot failed:', error)); };
            owner.once('destroyed', release); owner.on('render-process-gone', release);
        }
        switch (request.action) {
            case 'read': return store.read(owner, request.projectPath || null);
            case 'update': return store.update(owner, { ...request.snapshot, projectPath: request.projectPath || null });
            case 'discard': return store.discard(owner);
            default: throw new Error('Unknown recovery action.');
        }
    });
    return store;
}
module.exports = { RecoveryStore, registerRecoveryHandlers };
