const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function run(platform, fail = false, host = 'linux', dmgAvailable = true) {
    const packaged = [], errors = [], removed = [];
    const process = { platform: host, argv: ['node', 'build-package.js', ...(platform ? [platform] : [])], exitCode: 0,
        exit(code) { this.exitCode = code; throw new Error('exit ' + code); } };
    const context = { process, __dirname: path.join(__dirname, '..'), console: {
        log() {}, error: (...values) => errors.push(values.map(String).join(' '))
    }, require(name) {
        if (name === 'fs') return { existsSync: () => false, rmSync: name => removed.push(name) };
        if (name === 'path') return path;
        if (name === './package.json') return require('../package.json');
        if (name === 'child_process') return { exec(command, callback) { callback(null, '', ''); } };
        if (name === 'appdmg') {
            if (!dmgAvailable) throw new Error('Cannot find optional DMG native module');
            return () => { throw new Error('Unexpected DMG build'); };
        }
        if (name === '@electron/packager') return async options => {
            packaged.push(options); if (fail) throw new Error('Packager failed'); return [];
        };
        throw new Error('Unexpected import: ' + name);
    } };
    try { vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../build-package.js'), 'utf8'), context); }
    catch (error) { if (!error.message.startsWith('exit ')) throw error; }
    await new Promise(resolve => setImmediate(resolve));
    return { packaged, errors, removed, exitCode: process.exitCode };
}

test('the package builder retains Windows x64 and Linux native asset packaging', async () => {
    for (const [name, platform] of [['win64', 'win32'], ['linux', 'linux']]) {
        const result = await run(name);
        assert.equal(result.exitCode, 0);
        assert.equal(result.packaged[0].platform, platform);
        assert.equal(result.packaged[0].arch, 'x64');
        assert.equal(result.packaged[0].asar.unpackDir, 'main-process/ink');
        assert(result.packaged[0].extraResource.endsWith(path.sep + 'templates'));
    }
});

test('unsupported Windows 32-bit packaging fails before cleaning or downloading assets', async () => {
    const result = await run('win32');
    assert.notEqual(result.exitCode, 0);
    assert.equal(result.packaged.length, 0);
    assert.deepEqual(result.removed, []);
    assert.match(result.errors.join('\n'), /32.bit.*not supported|not supported.*32.bit/i);
});

test('packaging failures return a failing process status for CI', async () => {
    const result = await run('linux', true);
    assert.notEqual(result.exitCode, 0);
    assert.match(result.errors.join('\n'), /Packager failed/);
});

test('default packaging contains only supported platforms', async () => {
    const result = await run(undefined, false, 'darwin');
    assert.equal(result.exitCode, 0, result.errors.join('\n'));
    assert.deepEqual(result.packaged.map(options => options.platform), ['darwin', 'win32', 'linux']);
    assert.deepEqual(result.packaged.map(options => options.arch), ['universal', 'x64', 'x64']);
});
test('a local macOS app build does not load optional DMG native modules', async () => {
    const result = await run('mac', false, 'darwin', false);
    assert.equal(result.exitCode, 0, result.errors.join('\n'));
    assert.equal(result.packaged.length, 1);
    assert.equal(result.packaged[0].platform, 'darwin');
});

test('native packages use the fork identity without changing compiler and template packaging', async () => {
    for (const platform of ['linux', 'win64', 'mac']) {
        const result = await run(platform, false, 'darwin');
        assert.equal(result.exitCode, 0, result.errors.join('\n'));
        const options = result.packaged[0];
        assert.equal(options.name, 'Inkelos');
        assert.equal(options.executableName, 'inkelos');
        assert.equal(options.appBundleId, 'city.dimm.inkelos');
        if (platform === 'win64') assert.equal(options.win32metadata.CompanyName, 'Dimm City');
        assert.equal(options.asar.unpackDir, 'main-process/ink');
        assert(options.extraResource.endsWith(path.sep + 'templates'));
    }
});
