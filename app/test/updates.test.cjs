const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdates, releaseAllowed } = require('../main-process/updates.js');

function fixture(options = {}) {
    const app = new EventEmitter(), dialogs = [], saved = [], instances = [], opened = [];
    app.isPackaged = true;
    app.getVersion = () => '1.0.0';
    app.quit = () => { app.quitCalls = (app.quitCalls || 0) + 1; };
    const answers = [], releases = [];
    const controller = createUpdates({
        app, nativeSupported: true, readSettings: () => options.settings,
        saveSettings: value => saved.push(value), changed() {},
        dialog: { async showMessageBox(value) { dialogs.push(value); return { response: answers.shift() ?? 1 }; } },
        openExternal: async url => opened.push(url),
        fetch: async () => ({ ok: true, json: async () => releases }),
        createUpdater(channel) {
            const updater = new EventEmitter();
            updater.channel = channel;
            updater.checkForUpdates = async () => {
                updater.checks = (updater.checks || 0) + 1;
                updater.emit('update-available', { version: '1.1.0' });
            };
            updater.downloadUpdate = async () => {
                updater.downloads = (updater.downloads || 0) + 1;
                updater.emit('download-progress', { percent: 50 });
                updater.emit('update-downloaded', { version: '1.1.0' });
            };
            updater.quitAndInstall = () => { updater.installs = (updater.installs || 0) + 1; };
            instances.push(updater);
            options.configureUpdater?.(updater);
            return updater;
        },
        ...options
    });
    return { controller, app, dialogs, answers, saved, instances, opened, releases };
}

test('update channels include more stable releases and exclude unknown prereleases', () => {
    for (const [channel, allowed] of [['stable', ['1.1.0']], ['beta', ['1.1.0', '1.1.0-beta.1']],
        ['alpha', ['1.1.0', '1.1.0-beta.1', '1.1.0-alpha.1']]]) {
        for (const version of ['1.1.0', '1.1.0-beta.1', '1.1.0-alpha.1', '1.1.0-rc.1', 'not-a-version']) {
            assert.equal(releaseAllowed(version, channel), allowed.includes(version), `${channel}: ${version}`);
        }
    }
});
test('updates default to Stable and automatic checks, normalizing corrupt preferences', () => {
    for (const settings of [undefined, null, [], { channel: 'rc', checkAutomatically: 'no' }]) {
        const f = fixture({ settings });
        assert.equal(f.controller.settings().channel, 'stable');
        assert.equal(f.controller.settings().checkAutomatically, true);
    }
});
test('checks ask before downloading and a Later choice leaves an actionable menu', async () => {
    const f = fixture();
    await f.controller.check();
    assert.equal(f.instances[0].autoDownload, false);
    assert.equal(f.instances[0].autoInstallOnAppQuit, false);
    assert.equal(f.instances[0].downloads, undefined);
    assert.equal(f.controller.status().phase, 'available');
    assert.match(f.controller.menu()[0].label, /Download.*1\.1\.0/);
});
test('download consent is separate from restart consent', async () => {
    const f = fixture(); f.answers.push(0, 1);
    await f.controller.check();
    assert.equal(f.instances[0].downloads, 1);
    assert.equal(f.instances[0].installs, undefined);
    assert.equal(f.app.quitCalls, undefined);
    assert.equal(f.controller.status().phase, 'ready');
    assert.match(f.dialogs.at(-1).buttons[0], /Restart/);
});
test('restart first uses normal app quit and waits until all document close guards have succeeded', async () => {
    const f = fixture(); f.answers.push(0, 0);
    await f.controller.check();
    assert.equal(f.app.quitCalls, 1);
    assert.equal(f.instances[0].installs, undefined);
    let prevented = false;
    f.app.emit('will-quit', { preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(f.instances[0].installs, 1);
    assert.equal(f.app.listenerCount('will-quit'), 0);
});
test('canceling any document close cancels pending installation, including a later normal quit', async () => {
    const f = fixture(); f.answers.push(0, 0);
    await f.controller.check(); f.controller.cancelRestart();
    f.app.emit('will-quit', { preventDefault() { assert.fail('normal quit must not be intercepted'); } });
    assert.equal(f.instances[0].installs, undefined);
    assert.equal(f.controller.status().phase, 'ready');
});
test('switching channels replaces the provider and discards an old-channel staged update', async () => {
    const f = fixture(); f.answers.push(0, 1);
    await f.controller.check();
    assert.equal(f.controller.selectChannel('beta'), true);
    assert.equal(f.controller.status().version, null);
    assert.equal(f.saved.at(-1).channel, 'beta');
    await f.controller.check();
    assert.equal(f.instances[1].channel, 'beta');
    assert.equal(f.controller.selectChannel('stable'), true);
    await f.controller.check();
    assert.equal(f.instances[2].channel, 'stable');
    assert.equal(f.instances[0].listenerCount('update-downloaded'), 0);
});
test('an invalid channel is rejected without changing settings', () => {
    const f = fixture();
    assert.equal(f.controller.selectChannel('rc'), false);
    assert.equal(f.saved.length, 0);
});
test('a failed settings write leaves the selected channel unchanged', () => {
    const f = fixture({ saveSettings() { throw new Error('Read only'); } });
    assert.equal(f.controller.selectChannel('beta'), false);
    assert.equal(f.controller.settings().channel, 'stable');
    assert.match(f.dialogs.at(-1).message, /save.*settings/i);
});
test('overlapping checks and channel changes cannot race an active request', async () => {
    let finish;
    const f = fixture({ configureUpdater(updater) {
        updater.checkForUpdates = () => new Promise(resolve => { finish = resolve; });
    } });
    const checking = f.controller.check();
    await f.controller.check();
    assert.equal(f.controller.selectChannel('beta'), false);
    assert(f.controller.menu().every(item => item.type === 'separator' || item.enabled === false));
    finish(); await checking;
});
test('a canceled automatic prompt is not repeated for the same version; manual checks still show it', async () => {
    const f = fixture();
    await f.controller.check(false); await f.controller.check(false);
    assert.equal(f.dialogs.length, 1);
    await f.controller.check(true);
    assert.equal(f.dialogs.length, 2);
});
test('background checks are silent when disabled or offline; manual failures give useful feedback', async () => {
    const f = fixture({ settings: { checkAutomatically: false }, configureUpdater(updater) {
        updater.checkForUpdates = async () => { throw new Error('ENOTFOUND'); };
    } });
    await f.controller.check(false);
    assert.equal(f.instances.length, 0);
    await f.controller.check();
    assert.match(f.dialogs.at(-1).message, /could not check/i);
    assert.equal(f.controller.status().phase, 'idle');
});
test('a failed download can be retried without announcing an update as ready', async () => {
    const f = fixture(); await f.controller.check();
    const updater = f.instances[0], download = updater.downloadUpdate;
    updater.downloadUpdate = async () => { throw new Error('sha512 mismatch'); };
    await f.controller.action();
    assert.equal(f.controller.status().phase, 'available');
    assert.equal(f.app.quitCalls, undefined);
    updater.downloadUpdate = download;
    await f.controller.action();
    assert.equal(f.controller.status().phase, 'ready');
});
test('check failures preserve an already downloaded update', async () => {
    const f = fixture(); f.answers.push(0, 1); await f.controller.check();
    f.instances[0].checkForUpdates = async () => { throw new Error('offline'); };
    await f.controller.check();
    assert.equal(f.controller.status().phase, 'ready');
});
test('manual-download installs use the same channel policy and link to the exact matching release', async () => {
    const f = fixture({ nativeSupported: false, settings: { channel: 'beta' } });
    f.releases.push({ tag_name: 'v1.2.0-alpha.1' }, { tag_name: 'v1.1.0-beta.2' },
        { tag_name: 'v1.1.0', draft: true }, { tag_name: 'v1.0.1' }, { tag_name: 'v99.0.0-rc.1' });
    f.answers.push(0); await f.controller.check();
    assert.deepEqual(f.opened, ['https://github.com/dimm-city/inkelos/releases/tag/v1.1.0-beta.2']);
    assert.equal(f.instances.length, 0);
    assert.equal(f.app.quitCalls, undefined);
});
test('same and older releases never offer a downgrade when leaving a prerelease channel', async () => {
    const f = fixture({ nativeSupported: false });
    f.app.getVersion = () => '1.2.0-beta.1';
    f.releases.push({ tag_name: 'v1.1.0' }, { tag_name: 'v1.2.0-alpha.9' });
    await f.controller.check();
    assert.match(f.dialogs.at(-1).message, /up to date/i);
    assert.equal(f.controller.status().version, null);
});
test('a native install error keeps the update retryable and removes the quit interceptor', async () => {
    const f = fixture(); f.answers.push(0, 0); await f.controller.check();
    f.instances[0].quitAndInstall = () => f.instances[0].emit('error', new Error('installer missing'));
    f.app.emit('will-quit', { preventDefault() {} });
    assert.equal(f.controller.status().phase, 'ready');
    assert.equal(f.app.listenerCount('will-quit'), 0);
    assert.match(f.dialogs.at(-1).message, /could not install/i);
});
test('development builds never contact the update service automatically', async () => {
    const f = fixture(); f.app.isPackaged = false;
    await f.controller.check(false); await f.controller.check(true);
    assert.equal(f.instances.length, 0);
    assert.match(f.dialogs.at(-1).message, /packaged/i);
});
