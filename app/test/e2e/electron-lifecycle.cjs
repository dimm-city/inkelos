const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const runFile = promisify(execFile);

function bounded(operation, message, timeout) {
    let timer;
    return Promise.race([
        Promise.resolve().then(operation),
        new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), timeout); })
    ]).finally(() => clearTimeout(timer));
}

// Abrupt recovery tests must terminate Chromium descendants as well on Windows;
// parent-only kill can leave their inherited pipes open and prevent app 'close'.
async function terminateElectron(app, { platform = process.platform, run = runFile, timeout = 5000 } = {}) {
    const disconnected = app.waitForEvent('close');
    const closed = bounded(() => disconnected, 'Electron did not disconnect after forced termination.', timeout);
    const killed = platform === 'win32'
        ? run('taskkill', ['/pid', String(app.process().pid), '/T', '/F'], { timeout, windowsHide: true })
        : Promise.resolve().then(() => { if (!app.process().kill('SIGKILL')) throw new Error('Electron termination failed.'); });
    await Promise.all([closed, killed]);
}

async function closeElectron(app, prepare = async () => {}, options = {}) {
    const timeout = options.timeout || 5000;
    try {
        await bounded(async () => { await prepare(); await app.close(); }, 'Electron did not close during test teardown.', timeout);
    } catch (error) {
        try { await terminateElectron(app, options); }
        catch (cleanup) { error.message += ' Cleanup also failed: ' + cleanup.message; }
        throw error; // Cleanup must not turn a failed check into a passing test.
    }
}
module.exports = { terminateElectron, closeElectron };
