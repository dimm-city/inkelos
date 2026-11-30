const semver = require('semver');

const channels = ['stable', 'beta', 'alpha'];
const releasesUrl = 'https://github.com/dimm-city/inkelos/releases';

function releaseAllowed(version, channel) {
    if (!semver.valid(version)) return false;
    const prerelease = semver.prerelease(version);
    return !prerelease || (prerelease[0] === 'beta' && channel !== 'stable') ||
        (prerelease[0] === 'alpha' && channel === 'alpha');
}

function createNativeUpdater(channel) {
    const { AppImageUpdater, NsisUpdater } = require('electron-updater');
    const Updater = process.platform === 'win32' ? NsisUpdater : AppImageUpdater;
    const updater = new Updater({ provider: 'github', owner: 'dimm-city', repo: 'inkelos' });
    // A fresh instance lets Stable use the default latest*.yml feed, including
    // after switching away from a prerelease channel. Use only public APIs.
    if (channel !== 'stable') updater.channel = channel;
    updater.allowPrerelease = channel !== 'stable';
    updater.allowDowngrade = false;
    return updater;
}

function createUpdates({ app, dialog, readSettings, saveSettings, changed,
    nativeSupported, createUpdater = createNativeUpdater,
    fetch: request = (...args) => globalThis.fetch(...args), openExternal, restoreWindow = () => {}, translate: t = text => text }) {
    const stored = readSettings() || {};
    let settings = { channel: channels.includes(stored.channel) ? stored.channel : 'stable',
        checkAutomatically: stored.checkAutomatically !== false };
    let state = { phase: 'idle', version: null, percent: null };
    let updater, busy = false, notifiedVersion, installOnQuit, startupTimer, interval;

    const notify = () => changed();
    const setState = value => { state = { ...state, ...value }; notify(); };
    const message = (message, detail) => dialog.showMessageBox({
        type: 'info', title: t('Inkelos Updates'), message: t(message), detail,
        buttons: [t('OK')]
    });
    const error = (operation, cause) => {
        console.error(`Update ${operation} failed:`, cause);
        const detail = operation === 'save update settings' ? 'Your preference was not changed. Check that the application settings folder is writable.' :
            operation === 'install the update' ? 'Try again from Help → Updates, or download a fresh copy from GitHub. Your stories are saved.' :
                'Check your internet connection and try again. Your story has not been changed.';
        return message(`Could not ${operation}.`, t(detail));
    };

    function nativeUpdater() {
        if (!updater) {
            updater = createUpdater(settings.channel);
            updater.autoDownload = false;
            // Installation requires the author's explicit restart consent.
            updater.autoInstallOnAppQuit = false;
            updater.on('update-available', info => {
                if (releaseAllowed(info.version, settings.channel) && semver.gt(info.version, app.getVersion()))
                    setState({ phase: 'available', version: info.version });
            });
            updater.on('download-progress', info => {
                const percent = Math.floor(info.percent);
                if (state.percent !== percent) setState({ percent });
            });
            updater.on('update-downloaded', info => setState({ phase: 'ready', version: info.version, percent: null }));
            updater.on('error', cause => {
                // Check/download promises report their own failures. Install errors
                // arrive as events after all windows have closed.
                if (installOnQuit === null) {
                    installOnQuit = undefined;
                    setState({ phase: 'ready' });
                    restoreWindow();
                    void error('install the update', cause);
                }
            });
        }
        return updater;
    }

    async function availableRelease() {
        const response = await request('https://api.github.com/repos/dimm-city/inkelos/releases?per_page=100', {
            headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30000)
        });
        if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
        const releases = await response.json();
        return releases.filter(release => !release.draft && releaseAllowed(release.tag_name, settings.channel) &&
            semver.gt(release.tag_name, app.getVersion()))
            .sort((a, b) => semver.rcompare(a.tag_name, b.tag_name))[0];
    }

    function cancelRestart() {
        if (installOnQuit) {
            app.removeListener('will-quit', installOnQuit);
            installOnQuit = undefined;
            setState({ phase: 'ready' });
        }
    }

    function restart() {
        if (state.phase !== 'ready' || installOnQuit !== undefined) return;
        installOnQuit = event => {
            event.preventDefault();
            installOnQuit = null;
            try { updater.quitAndInstall(false, true); }
            catch (cause) {
                installOnQuit = undefined;
                setState({ phase: 'ready' });
                restoreWindow();
                void error('install the update', cause);
            }
        };
        app.once('will-quit', installOnQuit);
        setState({ phase: 'restarting' });
        // Inkelos's existing close/save prompts run first. The installer is
        // invoked only at will-quit, after every document has agreed to close.
        app.quit();
    }

    async function download() {
        if (!nativeSupported) {
            await openExternal(`${releasesUrl}/tag/${encodeURIComponent(state.tag)}`);
            return;
        }
        setState({ phase: 'downloading', percent: 0 });
        try {
            await nativeUpdater().downloadUpdate();
            if (state.phase !== 'ready') throw new Error('The download did not finish.');
        } catch (cause) {
            setState({ phase: 'available', percent: null });
            await error('download the update', cause);
            return;
        }
        const { response } = await dialog.showMessageBox({
            type: 'info', title: t('Update Ready'),
            message: `Inkelos ${state.version} ${t('is ready to install.')}`,
            detail: t('Restart to apply the update. You will be asked to save any unsaved stories.'),
            buttons: [t('Restart and Update'), t('Later')], defaultId: 1, cancelId: 1
        });
        if (response === 0) restart();
    }

    async function check(manual = true) {
        if (busy || state.phase === 'restarting' || (!manual && !settings.checkAutomatically)) return;
        if (!app.isPackaged) {
            if (manual) await message('Update checks are available in packaged builds.');
            return;
        }
        busy = true;
        const previous = { ...state };
        setState({ phase: 'checking' });
        try {
            // Preserve a verified download rather than replacing it on a recheck.
            if (previous.phase === 'ready') { setState(previous); return; }
            setState({ version: null, tag: null });
            if (nativeSupported) await nativeUpdater().checkForUpdates();
            else {
                const release = await availableRelease();
                if (release) setState({ phase: 'available', version: semver.clean(release.tag_name), tag: release.tag_name });
            }
            if (!state.version) {
                setState({ phase: 'idle' });
                if (manual) await message('You are up to date.', `Inkelos ${app.getVersion()} · ${settings.channel}`);
            } else if (manual || notifiedVersion !== state.version) {
                notifiedVersion = state.version;
                const { response } = await dialog.showMessageBox({
                    type: 'info', title: t('Update Available'),
                    message: `Inkelos ${state.version} ${t('is available.')}`,
                    detail: nativeSupported ? t('Download the update now, then restart when you are ready.') :
                        t('This installation requires a manual update. Open the release page to download and replace the app.'),
                    buttons: [t(nativeSupported ? 'Download Update' : 'Open Download Page'), t('Later')], defaultId: 1, cancelId: 1
                });
                if (response === 0) await download();
            }
        } catch (cause) {
            setState(previous);
            if (manual) await error('check for updates', cause);
            else console.warn('Update check failed:', cause.message);
        } finally { busy = false; notify(); }
    }

    function persist(value) {
        try { saveSettings(value); }
        catch (cause) { void error('save update settings', cause); return false; }
        settings = value;
        notify();
        return true;
    }

    function selectChannel(channel) {
        if (!channels.includes(channel) || busy || state.phase === 'restarting') return false;
        if (channel === settings.channel) return true;
        if (!persist({ ...settings, channel })) return false;
        updater?.removeAllListeners();
        updater = null;
        notifiedVersion = null;
        setState({ phase: 'idle', version: null, percent: null, tag: null });
        return true;
    }

    async function action() {
        if (busy || state.phase === 'restarting') return;
        if (state.phase === 'ready') return restart();
        if (state.phase !== 'available') return check();
        busy = true; notify();
        try { await download(); }
        catch (cause) { await error('open the download page', cause); }
        finally { busy = false; notify(); }
    }

    function menu() {
        const enabled = !busy && state.phase !== 'restarting';
        const labels = { idle: 'Check for Updates…', checking: 'Checking for Updates…',
            available: `${nativeSupported ? 'Download' : 'Download Page for'} Inkelos ${state.version}…`,
            downloading: `Downloading Update… ${state.percent ?? 0}%`, ready: 'Restart and Update…', restarting: 'Restarting…' };
        return [
            { label: t(labels[state.phase]), enabled, click: () => void action() },
            { type: 'separator' },
            { label: t('Release Channel'), enabled, submenu: channels.map(channel => ({
                label: t(channel[0].toUpperCase() + channel.slice(1)), type: 'radio', checked: settings.channel === channel,
                click: () => { if (selectChannel(channel)) void check(); }
            })) },
            { label: t('Check Automatically'), type: 'checkbox', enabled, checked: settings.checkAutomatically,
                click: item => persist({ ...settings, checkAutomatically: item.checked }) }
        ];
    }

    function start() {
        if (!app.isPackaged || interval) return;
        startupTimer = setTimeout(() => void check(false), 10000);
        interval = setInterval(() => void check(false), 4 * 60 * 60 * 1000);
        startupTimer.unref(); interval.unref();
        app.once('quit', () => { clearTimeout(startupTimer); clearInterval(interval); });
    }

    return { check, action, menu, start, cancelRestart, selectChannel,
        settings: () => ({ ...settings }), status: () => ({ ...state }) };
}

module.exports = { createUpdates, releaseAllowed };
