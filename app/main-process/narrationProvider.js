// Installation-local connection settings. Only the host can retrieve the key.
function createNarrationProvider({ read, write, safeStorage }) {
    let sessionKey;
    function publicSettings() {
        const saved = read() || {};
        return { endpoint: saved.endpoint || '', model: saved.model || '', hasKey: !!(sessionKey || saved.encryptedKey), rememberKey: sessionKey === undefined };
    }
    async function credentials() {
        const saved = read() || {};
        let key = sessionKey || '';
        if (sessionKey === undefined && saved.encryptedKey) {
            try { key = (await safeStorage.decryptStringAsync(Buffer.from(saved.encryptedKey, 'base64'))).result; }
            catch { throw Error('The saved speech key is unavailable. Enter it again in Speech provider settings.'); }
        }
        return { endpoint: saved.endpoint || '', model: saved.model || '', key };
    }
    async function save(value) {
        let url;
        try { url = new URL(value.endpoint); } catch { throw Error('Enter the full speech endpoint URL.'); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw Error('Use an HTTP(S) endpoint without embedded credentials or a fragment.');
        if (typeof value.model !== 'string' || !value.model.trim() || typeof value.key !== 'string' || /[^\x21-\x7e]/.test(value.key)) throw Error('Enter a model and a valid API key (optional for an unauthenticated endpoint).');
        if (typeof value.rememberKey !== 'boolean') throw Error('Choose whether to remember the API key.');
        const key = value.clearKey ? '' : value.key || (await credentials()).key;
        const saved = { endpoint: url.href, model: value.model.trim() };
        if (value.rememberKey && key) {
            if (!(await safeStorage.isAsyncEncryptionAvailable()) || safeStorage.getSelectedStorageBackend?.() === 'basic_text') throw Error('Secure key storage is unavailable. Uncheck Remember API key to use it for this session.');
            saved.encryptedKey = (await safeStorage.encryptStringAsync(key)).toString('base64');
        }
        write(saved); sessionKey = value.rememberKey ? undefined : key;
        return publicSettings();
    }
    return { publicSettings, credentials, save };
}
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
function speechFailure(id, error) {
    // Transport errors may contain credentials or private endpoint URLs.
    const detail = /^HTTP [1-5]\d{2}$/.test(error.message) ? ': ' + error.message : '. Check the connection, WAV support and model.';
    return Error('Speech request failed for ' + id + detail);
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
        throw speechFailure(line.id, error);
    }
}
module.exports = { createNarrationProvider, requestSpeech, validateWav };
