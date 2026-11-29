const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { terminateElectron, closeElectron } = require('./e2e/electron-lifecycle.cjs');
function fixture() {
    const { EventEmitter } = require('node:events');
    let disconnected, killed = 0, closes = 0;
    const closing = new Promise(resolve => { disconnected = resolve; });
    const child = new EventEmitter(); child.pid = 4172; child.exitCode = null; child.signalCode = null;
    const exit = () => { child.exitCode = 1; child.emit('exit', 1, null); };
    const closed = () => { exit(); disconnected(); };
    child.kill = signal => { assert.equal(signal, 'SIGKILL'); killed++; closed(); return true; };
    const app = { process: () => child,
        waitForEvent: name => { assert.equal(name, 'close'); return closing; }, close: async () => { closes++; } };
    return { app, child, closed, disconnected, exit, killed: () => killed, closes: () => closes };
}
test('Windows forced recovery termination kills only the owned Electron process tree', async () => {
    const f = fixture(), calls = []; let subscribed = false;
    const wait = f.app.waitForEvent; f.app.waitForEvent = (...args) => { subscribed = true; return wait(...args); };
    await terminateElectron(f.app, { platform: 'win32', run: async (...args) => { calls.push(args); f.closed(); assert.equal(subscribed, true, 'subscribe before terminating a fast Windows process'); } });
    assert.deepEqual(calls[0].slice(0, 2), ['taskkill', ['/pid', '4172', '/T', '/F']]);
    assert.equal(calls[0][2].timeout, 5000); assert.equal(f.killed(), 0);
});
test('other platforms retain actual SIGKILL and await application disconnection', async () => {
    const f = fixture(); await terminateElectron(f.app, { platform: 'linux' }); assert.equal(f.killed(), 1);
});
test('normal Electron teardown never force-kills a healthy application', async () => {
    const f = fixture(); await closeElectron(f.app, async () => {}); assert.equal(f.closes(), 1); assert.equal(f.killed(), 0);
});
test('a stalled normal close is bounded, forcibly cleaned up, and remains a failing check', async () => {
    const f = fixture(); f.app.close = () => new Promise(() => {});
    await assert.rejects(closeElectron(f.app, async () => {}, { timeout: 5, platform: 'linux' }), /did not close/);
    assert.equal(f.killed(), 1);
});
test('failed renderer preparation is preserved after isolated application cleanup', async () => {
    const f = fixture();
    await assert.rejects(closeElectron(f.app, async () => { throw new Error('Renderer cleanup failed'); }, { platform: 'linux' }), /Renderer cleanup failed/);
    assert.equal(f.killed(), 1);
});

test('a taskkill descendant race is accepted only after the captured owned process exits and app disconnects', async () => {
    const f = fixture(); let processCalls = 0;
    f.app.process = () => { assert.equal(++processCalls, 1, 'capture the process before app disconnection invalidates the Playwright handle'); return f.child; };
    await terminateElectron(f.app, { platform: 'win32', run: async () => { f.closed(); throw new Error('No running instance of descendant'); } });
    assert.equal(processCalls, 1);
});
test('a real taskkill failure with the main process still alive remains a bounded failing check', async () => {
    const f = fixture();
    await assert.rejects(terminateElectron(f.app, { platform: 'win32', timeout: 5, run: async () => { throw new Error('Termination denied'); } }), /Termination denied/);
    assert.equal(f.child.exitCode, null);
});
test('app disconnection alone cannot hide failed termination of the owned process', async () => {
    const f = fixture();
    await assert.rejects(terminateElectron(f.app, { platform: 'win32', timeout: 5, run: async () => { f.disconnected(); throw new Error('Taskkill failed with live main'); } }), /Taskkill failed with live main/);
    assert.equal(f.child.exitCode, null);
});
test('main-process exit alone cannot hide a remaining live app connection', async () => {
    const f = fixture();
    await assert.rejects(terminateElectron(f.app, { platform: 'win32', timeout: 5, run: async () => { f.exit(); throw new Error('Taskkill left a connection'); } }), /Taskkill left a connection/);
});
