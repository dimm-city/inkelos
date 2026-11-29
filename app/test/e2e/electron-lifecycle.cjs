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
    const child = app.process(); // Playwright may invalidate this handle after disconnection.
    const disconnected = app.waitForEvent('close');
    let onExit;
    const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() :
        new Promise(resolve => { onExit = resolve; child.once('exit', onExit); });
    const finished = bounded(() => Promise.all([disconnected, exited]), 'Electron did not terminate and disconnect after forced termination.', timeout);
    let killError;
    const killed = Promise.resolve().then(() => platform === 'win32'
        ? run('taskkill', ['/pid', String(child.pid), '/T', '/F'], { timeout, windowsHide: true })
        : (() => { if (!child.kill('SIGKILL')) throw new Error('Electron termination failed.'); })())
        .catch(error => { killError = error; });
    try {
        // taskkill can report an already-exiting descendant as a failure. Accept
        // that race only after both owned-main exit and app disconnection occur.
        await Promise.all([finished, killed]);
    } catch (error) {
        if (killError) { killError.message += ' ' + error.message; throw killError; }
        throw error;
    } finally { if (onExit) child.removeListener('exit', onExit); }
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
