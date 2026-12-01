const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { analyze, sourceFiles } = require('./fta.cjs');
const { lintBudgets, ftaBudgets, increases, scoreChanges } = require('./quality-ratchet.cjs');
const root = path.resolve(__dirname, '..');
const appRequire = createRequire(path.join(root, 'app/package.json'));
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

function baselineChanges(base, repository = root) {
    const run = (command, args) => execFileSync(command, args, { cwd: repository, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    run('git', ['rev-parse', '--verify', base + '^{commit}']);
    const failures = [];
    for (const [file, budgets] of [['eslint-suppressions.json', lintBudgets], ['fta-baseline.json', ftaBudgets]]) {
        // The first gate rollout has no baseline in its parent. Later PRs and
        // pushes must compare with the actual base commit, never their own HEAD.
        if (!run('git', ['ls-tree', '--name-only', base, '--', file]).trim()) continue;
        const previous = budgets(JSON.parse(run('git', ['show', base + ':' + file])));
        failures.push(...increases(budgets(JSON.parse(fs.readFileSync(path.join(repository, file), 'utf8'))), previous).map(value => file + ': ' + value));
    }
    return failures;
}
async function checkFTA(args) {
    const scores = await analyze(root), filename = path.join(root, 'fta-baseline.json');
    const init = args.includes('--init'), baseline = init ? { version: 1, ftaVersion: '3.0.0', newFileLimit: 60, files: {} } : read('fta-baseline.json');
    if (args.includes('--ratchet') || init) {
        for (const [file, score] of Object.entries(scores)) {
            if (!init && score > (baseline.files[file] ?? baseline.newFileLimit)) throw Error('Cannot raise FTA allowance: ' + file);
        }
        baseline.files = Object.fromEntries(Object.entries(scores).filter(([, score]) => score > baseline.newFileLimit));
        fs.writeFileSync(filename, JSON.stringify(baseline, null, 2) + '\n');
    }
    const failures = scoreChanges(scores, baseline);
    console.log('FTA: ' + Object.keys(scores).length + ' JavaScript files; ' + Object.keys(baseline.files).length + ' legacy allowances.');
    return failures;
}
async function main(args) {
    const mode = args[0], failures = [];
    if (mode !== 'fta') {
        lintBudgets(read('eslint-suppressions.json'), new Set(await sourceFiles(root)));
        const manifest = appRequire.resolve('eslint/package.json');
        const cli = path.resolve(path.dirname(manifest), appRequire('eslint/package.json').bin.eslint);
        execFileSync(process.execPath, [cli, '--config', 'app/eslint.config.mjs', '--suppressions-location', 'eslint-suppressions.json', '--max-warnings', '0', 'app', 'build', 'templates'], { cwd: root, stdio: 'inherit' });
    }
    failures.push(...await checkFTA(args));
    if (mode !== 'fta') {
        const index = args.indexOf('--base');
        const base = index < 0 ? process.env.QUALITY_BASE || 'HEAD' : args[index + 1];
        if (!base) throw Error('Provide a commit after --base.');
        failures.push(...baselineChanges(base));
    }
    if (failures.length) throw Error(failures.join('\n'));
}
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { baselineChanges };
