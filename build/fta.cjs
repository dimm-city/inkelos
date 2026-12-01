const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const appRequire = createRequire(path.resolve(__dirname, '../app/package.json'));

function binaryPath() {
    if (appRequire('fta-cli/package.json').version !== '3.0.0') throw Error('Install the pinned FTA 3.0.0 before checking its baseline.');
    const platforms = { linux: 'unknown-linux-musl', darwin: 'apple-darwin', win32: 'pc-windows-msvc' };
    const architectures = { x64: 'x86_64', arm64: 'aarch64' };
    const target = architectures[process.arch] + '-' + platforms[process.platform];
    const file = path.join(path.dirname(appRequire.resolve('fta-cli/package.json')), 'binaries', 'fta-' + target, process.platform === 'win32' ? 'fta.exe' : 'fta');
    if (!fs.existsSync(file)) throw Error('FTA 3.0.0 has no binary for this platform.');
    return file;
}
async function sourceFiles(root) {
    const { files, ignores } = await import(pathToFileURL(path.join(root, 'app/eslint.config.mjs')).href);
    return [...fs.globSync(files, { cwd: root, exclude: ignores })].map(file => file.split(path.sep).join('/')).sort();
}
async function analyze(root) {
    const selected = (await sourceFiles(root)).filter(file => !file.endsWith('.svelte'));
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'inkelos-fta-'));
    try {
        const names = new Map();
        for (const [index, file] of selected.entries()) {
            const name = index + path.extname(file);
            names.set(name, file.split(path.sep).join('/'));
            fs.copyFileSync(path.join(root, file), path.join(stage, name));
        }
        // Flat staging keeps dependencies, generated files and FTA's default
        // build/ exclusion out of the analysis. Imports are parsed, not executed.
        const config = path.join(stage, 'fta.json');
        fs.writeFileSync(config, JSON.stringify({ extensions: ['.cjs', '.mjs'], exclude_under: 0, include_comments: false }));
        const output = execFileSync(binaryPath(), [stage, '--config-path', config, '--json'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
        const metrics = JSON.parse(output), scores = {};
        for (const result of metrics) {
            const file = names.get(path.basename(result.file_name));
            if (!file || !Number.isFinite(result.fta_score)) throw Error('FTA returned an invalid file or score.');
            scores[file] = Number(result.fta_score.toFixed(2));
        }
        // FTA omits files with no code. Verify their AST before recording zero;
        // a parse failure or a missing nonempty file must never become a pass.
        for (const file of names.values()) {
            if (Object.hasOwn(scores, file)) continue;
            const linter = new (appRequire('eslint').Linter)();
            linter.verify(fs.readFileSync(path.join(root, file), 'utf8'));
            if (linter.getSourceCode()?.ast.body.length !== 0) throw Error('FTA did not analyze ' + file);
            scores[file] = 0;
        }
        return Object.fromEntries(Object.entries(scores).sort(([a], [b]) => a.localeCompare(b, 'en')));
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
module.exports = { analyze, sourceFiles };
