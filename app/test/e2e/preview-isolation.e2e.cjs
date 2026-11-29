const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright-core');
const { BrowserPreview } = require('../../main-process/browserPreview.js');

describe('sandboxed embedded preview isolation', function() {
    this.timeout(30000);
    it('denies host/parent access while supporting same-origin storage, SSE and audio', async function() {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inky-frame-test-'));
        const preview = new BrowserPreview();
        let app;
        try {
            await preview.ready;
            const directory = path.join(preview.root, '1');
            await fs.mkdir(directory);
            // A short PCM WAV verifies real media decoding, not only a successful asset request.
            const wav = Buffer.alloc(44 + 800);
            wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
            wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
            wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32);
            wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(800, 40); wav.fill(128, 44);
            await fs.writeFile(path.join(directory, 'tone.wav'), wav);
            await fs.writeFile(path.join(directory, 'index.html'), `<!doctype html><html><head></head><body>
                <audio controls src="tone.wav"></audio><button id="play">Play</button><script>
                window.probe = { require: typeof require, process: typeof process, Buffer: typeof Buffer,
                    ipc: typeof ipcRenderer, platform: typeof platform };
                for (const key of ['document', 'require']) {
                    try { parent[key]; probe[key + 'Blocked'] = false; }
                    catch (error) { probe[key + 'Blocked'] = error.name === 'SecurityError'; }
                }
                try { top.location = 'http://127.0.0.1/escape'; probe.topBlocked = false; }
                catch (error) { probe.topBlocked = error.name === 'SecurityError'; }
                localStorage.setItem('inky-frame', 'saved'); probe.storage = localStorage.getItem('inky-frame');
                const events = new EventSource('__inky/events');
                events.onmessage = event => { probe.sse = JSON.parse(event.data).revision; };
                const audio = document.querySelector('audio');
                audio.onloadedmetadata = () => { probe.audio = audio.duration; };
                document.querySelector('#play').onclick = async () => { await audio.play(); probe.played = true; };
                </script></body></html>`);
            await preview.publish(1, {}, null);
            const sourceRoot = path.resolve(process.env.INKY_SOURCE_ROOT || path.join(__dirname, '../../..'));
            const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
            app = await _electron.launch({
                executablePath: path.resolve(process.env.INKY_EXECUTABLE || process.env.ELECTRON_EXECUTABLE || require('electron')),
                args: [...(process.env.INKY_EXECUTABLE ? [] : [path.join(sourceRoot, 'app/main-process/main.js')]),
                    ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []),
                    '--disable-gpu', '--user-data-dir=' + path.join(root, 'profile')],
                env, cwd: sourceRoot, chromiumSandbox: true
            });
            const page = await app.firstWindow();
            await page.waitForFunction(() => document.querySelector('.cm-content'));
            const hostUrl = page.url();
            await page.evaluate(url => {
                const frame = document.createElement('iframe');
                frame.id = 'isolation-probe'; frame.title = 'Isolation probe';
                frame.sandbox = 'allow-scripts allow-same-origin'; frame.allow = 'autoplay';
                frame.style.cssText = 'position:fixed;inset:100px;width:400px;height:200px;z-index:10000';
                frame.src = url; document.body.append(frame);
            }, preview.url);
            const frame = await (await page.locator('#isolation-probe').elementHandle()).contentFrame();
            await frame.waitForFunction(() => probe.sse === 1 && probe.audio > 0);
            const probe = await frame.evaluate(() => probe);
            for (const key of ['require', 'process', 'Buffer', 'ipc', 'platform']) assert.equal(probe[key], 'undefined', key);
            for (const key of ['documentBlocked', 'requireBlocked', 'topBlocked']) assert.equal(probe[key], true, key);
            assert.equal(probe.storage, 'saved');
            assert.equal(page.url(), hostUrl);
            await frame.locator('#play').click();
            await frame.waitForFunction(() => probe.played);
            await frame.evaluate(() => location.reload());
            await frame.waitForFunction(() => probe.storage === 'saved' && probe.sse === 1);
        } finally {
            if (app) await app.close();
            await preview.close();
            await fs.rm(root, { recursive: true, force: true });
        }
    });
});
