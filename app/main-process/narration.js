const fs = require('fs');
const path = require('path');
const { collectLines, hash } = require('../narration');
const Settings = require('../projectSettings');
const { rejectDestinationSymlink } = require('../webTemplates');

function validateWav(bytes) {
    if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE' || bytes.readUInt32LE(4) + 8 !== bytes.length) throw Error('The speech endpoint must return a complete WAV recording.');
    let format = false, samples = 0, alignment = 0;
    for (let offset = 12; offset + 8 <= bytes.length;) {
        const size = bytes.readUInt32LE(offset + 4), start = offset + 8;
        if (start + size > bytes.length) throw Error('The speech endpoint returned a truncated WAV recording.');
        const kind = bytes.toString('ascii', offset, offset + 4);
        if (kind === 'fmt ' && size >= 16) alignment = bytes.readUInt16LE(start + 12);
        if (kind === 'fmt ') format = size >= 16 && [1, 3].includes(bytes.readUInt16LE(start)) && bytes.readUInt16LE(start + 2) > 0 && bytes.readUInt32LE(start + 4) > 0 && bytes.readUInt16LE(start + 12) > 0;
        if (kind === 'data') samples += size;
        offset = start + size + (size % 2);
    }
    if (!format || !samples || !alignment || samples % alignment) throw Error('The speech endpoint returned WAV without valid audio data.');
    return bytes;
}
async function requestSpeech(provider, line, signal) {
    try {
        const response = await fetch(provider.endpoint, { method: 'POST', redirect: 'error',
            signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(1200000)]),
            headers: { 'Content-Type': 'application/json', ...(provider.key ? { Authorization: 'Bearer ' + provider.key } : {}) },
            body: JSON.stringify({ model: provider.model, voice: line.voice, input: line.text, response_format: 'wav' }) });
        if (!response.ok) { await response.body?.cancel(); throw Error('HTTP ' + response.status); }
        const chunks = []; let size = 0;
        for await (const chunk of response.body) {
            size += chunk.length; if (size > 128000000) throw Error('Response exceeds 128 MB'); chunks.push(chunk);
        }
        return validateWav(Buffer.concat(chunks));
    } catch (error) {
        signal?.throwIfAborted();
        throw Error('Speech request failed for ' + line.id + (error.message.startsWith('HTTP ') ? ': ' + error.message : '. Check the connection, WAV support and model.') );
    }
}
async function readJSON(file, fallback) {
    try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return fallback; throw Error('Cannot read ' + path.basename(file) + ': ' + error.message); }
}
async function regularTarget(file) {
    await rejectDestinationSymlink(file);
    try { if (!(await fs.promises.lstat(file)).isFile()) throw Error('Narration destination must be a regular file: ' + path.basename(file)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
}
async function generateNarration(root, content, { provider, signal, request = requestSpeech, approve = async () => true, beforePublish = async () => {}, progress = () => {}, cacheName = '.narration.json' }) {
    for (const name of ['', 'audio', cacheName, 'story-assets.json', 'story-assets.js']) await rejectDestinationSymlink(path.join(root, name));
    for (const name of [cacheName, 'story-assets.json', 'story-assets.js']) await regularTarget(path.join(root, name));
    const assets = await readJSON(path.join(root, 'story-assets.json'), {});
    const cache = await readJSON(path.join(root, cacheName), { version: 1, lines: {} });
    if (!assets || typeof assets !== 'object' || Array.isArray(assets) || cache?.version !== 1 || !cache.lines || typeof cache.lines !== 'object') throw Error('Invalid narration bindings or cache. Restore their last valid version before recording.');
    const lines = await collectLines(content, { signal, seed: assets.seed ?? 1 });
    const pending = [], records = {}, audio = {};
    for (const line of lines.filter(line => line.narration !== 'dynamic')) {
        const file = 'audio/' + line.id + '.wav', target = path.join(root, file);
        await regularTarget(target);
        const fingerprint = hash(JSON.stringify([line.text, line.speaker, line.voice, provider.endpoint, provider.model]));
        const old = cache.lines[line.id]; let checksum;
        try { checksum = hash(validateWav(await fs.promises.readFile(target))); }
        catch (error) { if (error.code !== 'ENOENT' && old?.fingerprint === fingerprint) throw error; }
        if (!old || old.fingerprint !== fingerprint || old.sha256 !== checksum) pending.push({ ...line, file, fingerprint });
        else records[line.id] = old;
    }
    const dynamic = lines.filter(line => line.narration === 'dynamic').length;
    if (pending.length && !(await approve(pending))) return { canceled: true, generated: 0, dynamic };
    signal?.throwIfAborted();
    const stage = await fs.promises.mkdtemp(path.join(root, '.narration-stage-'));
    const outputs = [], replaced = [];
    try {
        for (const [index, line] of pending.entries()) {
            signal?.throwIfAborted(); progress('Recording ' + (index + 1) + '/' + pending.length + ' · ' + line.speaker);
            const bytes = validateWav(await request(provider, line, signal)); signal?.throwIfAborted();
            const staged = path.join(stage, line.id + '.wav'); await fs.promises.writeFile(staged, bytes);
            records[line.id] = { fingerprint: line.fingerprint, sha256: hash(bytes) };
            outputs.push({ staged, target: path.join(root, line.file) });
        }
        for (const line of lines.filter(line => line.narration !== 'dynamic')) {
            const { id, text, speaker, voice } = line;
            audio[id] = { id, text, speaker, voice, src: 'audio/' + id + '.wav', sha256: records[id].sha256 };
        }
        const bindings = { ...assets, seed: assets.seed ?? 1, audio, narrationCoverage: dynamic ? 'partial' : 'complete' };
        const documents = { [cacheName]: JSON.stringify({ version: 1, lines: records }, null, 2) + '\n',
            'story-assets.json': JSON.stringify(bindings, null, 2) + '\n',
            'story-assets.js': 'window.storyAssets=' + JSON.stringify(bindings).replace(/</g, '\\u003c') + ';\n' };
        for (const [name, contents] of Object.entries(documents)) {
            const staged = path.join(stage, name); await fs.promises.writeFile(staged, contents); outputs.push({ staged, target: path.join(root, name) });
        }
        // Preflight again after the network calls. No asynchronous work separates
        // the final cancellation check from publishing (with rollback on error).
        for (const entry of outputs) { await rejectDestinationSymlink(path.dirname(entry.target)); await regularTarget(entry.target); }
        await beforePublish(); signal?.throwIfAborted();
        fs.mkdirSync(path.join(root, 'audio'), { recursive: true });
        for (const [index, entry] of outputs.entries()) {
            const backup = path.join(stage, 'backup-' + index);
            const exists = fs.existsSync(entry.target);
            if (exists) fs.renameSync(entry.target, backup);
            replaced.push({ ...entry, backup, exists }); fs.renameSync(entry.staged, entry.target);
        }
        return { generated: pending.length, dynamic, total: Object.keys(audio).length };
    } catch (error) {
        for (const entry of replaced.reverse()) { fs.rmSync(entry.target, { force: true }); if (entry.exists) fs.renameSync(entry.backup, entry.target); }
        throw error;
    } finally { await fs.promises.rm(stage, { recursive: true, force: true }); }
}

function registerNarrationHandlers(ipcMain, { windows, compiler, provider, dialog }) {
    const jobs = new Map(), states = new WeakMap();
    function owner(event) {
        const win = windows.withWebContents(event.sender);
        if (!win || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw Error('Narration must originate from a project main frame.');
        return win;
    }
    function status(win, value) {
        states.set(win, value);
        if (!win.browserWindow.isDestroyed()) win.browserWindow.webContents.send('narration-status', value);
    }
    const cancel = win => { for (const job of jobs.values()) if (job.win === win) job.controller.abort(); };
    ipcMain.on('narration-cancel', event => {
        const win = windows.withWebContents(event.sender);
        if (win && event.senderFrame === event.sender.mainFrame) cancel(win);
    });
    ipcMain.handle('narration-settings', event => {
        const win = owner(event);
        return { provider: provider.publicSettings(), policy: Settings.narration(win.settings).onSave, ...(states.get(win) || {}) };
    });
    ipcMain.handle('narration-provider-save', async (event, value) => { owner(event); const saved = await provider.save(value); for (const job of jobs.values()) job.controller.abort(); return saved; });
    ipcMain.handle('narration-policy-save', (event, onSave) => {
        const win = owner(event);
        if (!win.mainInkAbsPath) throw Error('Save this story before choosing its narration policy.');
        Settings.writeNarration(win.mainInkAbsPath, { onSave }); win.refreshProjectSettings(win.mainInkAbsPath); return onSave;
    });
    ipcMain.handle('narration-generate', async (event, request) => {
        const win = owner(event), main = win.mainInkAbsPath;
        if (!main) throw Error('Save this story before recording narration.');
        const policy = Settings.narration(Settings.read(main)).onSave;
        if (request?.automatic && (policy === 'manual' || !provider.publicSettings().endpoint)) return { skipped: true };
        const json = compiler.getExportArtifact(request?.sessionId, event.sender);
        if (jobs.has(main)) throw Error('Narration is already being recorded for this story.');
        const controller = new AbortController(), job = { win, controller }; jobs.set(main, job);
        const closed = () => controller.abort(); win.browserWindow.once('closed', closed);
        try {
            status(win, { busy: true, message: 'Checking narration…' });
            const credentials = await provider.credentials();
            if (!credentials.endpoint || !credentials.model) throw Error('Configure Speech provider in Story settings first.');
            const content = JSON.parse((await fs.promises.readFile(json, 'utf8')).replace(/^\uFEFF/, ''));
            const root = path.dirname(main), cacheName = path.basename(main, '.ink') + '.narration.json';
            const first = !fs.existsSync(path.join(root, cacheName));
            const result = await generateNarration(root, content, { provider: credentials, signal: controller.signal, cacheName,
                progress: message => status(win, { busy: true, message }),
                approve: async lines => {
                    if (!request.automatic || policy === 'automatic') return true;
                    const response = await dialog.showMessageBox(win.browserWindow, { type: 'question', title: 'Update story narration?',
                        message: lines.length + (lines.length === 1 ? ' clip needs recording' : ' clips need recording'), detail: lines.slice(0, 12).map(line => line.speaker + ': ' + line.text).join('\n') + (lines.length > 12 ? '\n…' : ''),
                        buttons: ['Record clips', 'Not now'], defaultId: 0, cancelId: 1 });
                    return response.response === 0;
                },
                beforePublish: async () => {
                    if (win.mainInkAbsPath !== main) throw Error('The active story changed. Record its narration again.');
                    controller.signal.throwIfAborted();
                    if (first) {
                        const saved = Settings.read(main), options = Settings.webExport(saved, main);
                        Settings.writeWebExport(main, { include: [...new Set([...options.include, 'audio/**', 'story-assets.json', 'story-assets.js'])] });
                        win.refreshProjectSettings(main);
                    }
                } });
            status(win, { busy: false, message: result.canceled ? 'Recording postponed.' : result.generated + (result.generated === 1 ? ' clip recorded · ' : ' clips recorded · ') + result.dynamic + (result.dynamic === 1 ? ' dynamic line' : ' dynamic lines'), ...result });
            return result;
        } catch (error) {
            const message = controller.signal.aborted ? 'Recording canceled because the story changed.' : error.message;
            status(win, { busy: false, message, error: !controller.signal.aborted });
            if (!controller.signal.aborted) throw Error(message);
            return { canceled: true };
        } finally { if (jobs.get(main) === job) jobs.delete(main); win.browserWindow.removeListener('closed', closed); }
    });
}
module.exports = { generateNarration, registerNarrationHandlers, requestSpeech, validateWav };
