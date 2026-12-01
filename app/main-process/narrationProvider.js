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
module.exports = { createNarrationProvider };
