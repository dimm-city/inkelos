const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { lintBudgets, ftaBudgets, increases, scoreChanges } = require('../../build/quality-ratchet.cjs');

test('lint ratchets compare per-file/per-rule debt without transferring allowances', () => {
    const old = lintBudgets({ 'app/old.js': { 'no-undef': { count: 2 }, complexity: { count: 1 } } });
    assert.deepEqual(increases(lintBudgets({ 'app/old.js': { 'no-undef': { count: 1 } } }), old), []);
    assert.equal(increases(lintBudgets({ 'app/new.js': { 'no-undef': { count: 1 } } }), old).length, 1);
    assert.equal(increases(lintBudgets({ 'app/old.js': { 'no-undef': { count: 3 } } }), old).length, 1);
    assert.throws(() => lintBudgets({ 'app/old.js': { 'no-undef': { count: '2' } } }), /count/);
    assert.throws(() => lintBudgets({ 'app/removed.js': { 'no-undef': { count: 1 } } }, new Set()), /stale/);
});
test('FTA ratchets reject regressions, require pruning improvements and keep new files within the cap', () => {
    const baseline = { version: 1, ftaVersion: '3.0.0', newFileLimit: 60, files: { 'app/old.js': 80 } };
    assert.deepEqual(scoreChanges({ 'app/old.js': 80, 'app/new.js': 45 }, baseline), []);
    assert(scoreChanges({ 'app/old.js': 81 }, baseline).some(value => value.includes('app/old.js')));
    assert(scoreChanges({ 'app/old.js': 79 }, baseline).some(value => value.includes('ratchet')));
    assert(scoreChanges({ 'app/new.js': 61 }, baseline).some(value => value.includes('app/new.js')));
    assert(scoreChanges({}, baseline).some(value => value.includes('ratchet')));
    assert.equal(increases(ftaBudgets({ ...baseline, newFileLimit: 70 }), ftaBudgets(baseline)).length, 1);
});

test('the real lint CLI rejects new violations and requires pruning fixed legacy debt', function() {
    // Six CLI startups can exceed 20 seconds on Intel macOS CI runners.
    this.timeout(45000);
    const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
    const root = path.resolve(__dirname, '../..'), folder = fs.mkdtempSync(path.join(__dirname, 'quality-fixture-'));
    const file = path.join(folder, 'example.cjs'), suppressions = path.join(folder, 'suppressed.json');
    const cli = path.resolve(path.dirname(require.resolve('eslint/package.json')), require('eslint/package.json').bin.eslint);
    const lint = (...extra) => execFileSync(process.execPath, [cli, '--config', 'app/eslint.config.mjs', '--suppressions-location', suppressions, '--max-warnings', '0', file, ...extra], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    try {
        fs.writeFileSync(suppressions, '{}'); fs.writeFileSync(file, 'module.exports = missingQualityFixture;\n');
        assert.throws(() => lint(), error => error.status === 1 && error.stdout.includes('no-undef'));
        lint('--suppress-all'); lint();
        fs.writeFileSync(file, 'module.exports = 1;\n');
        assert.throws(() => lint(), error => error.status !== 0 && error.stderr.includes('suppressions'));
        lint('--prune-suppressions'); lint(); assert.deepEqual(JSON.parse(fs.readFileSync(suppressions)), {});
    } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
test('the pinned FTA measures maintained CommonJS files and excludes generated output', async function() {
    this.timeout(20000);
    const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
    const { analyze } = require('../../build/fta.cjs'), root = path.resolve(__dirname, '../..');
    const folder = fs.mkdtempSync(path.join(__dirname, 'quality-fixture-'));
    const generated = path.join(root, 'app/renderer/story-map/generated', 'quality-fixture-' + randomUUID() + '.js');
    try {
        fs.mkdirSync(path.dirname(generated), { recursive: true }); fs.writeFileSync(generated, 'const = deliberately invalid generated fixture;');
        fs.writeFileSync(path.join(folder, 'sample.cjs'), 'module.exports = value => value ? 1 : 0;\n');
        fs.writeFileSync(path.join(folder, 'empty.cjs'), ''); fs.writeFileSync(path.join(folder, 'comment.cjs'), '// placeholder\n');
        const scores = await analyze(root), name = path.relative(root, path.join(folder, 'sample.cjs')).split(path.sep).join('/');
        assert.equal(scores[name.replace('sample.cjs', 'empty.cjs')], 0); assert.equal(scores[name.replace('sample.cjs', 'comment.cjs')], 0);
        assert(Number.isFinite(scores[name])); assert(!Object.keys(scores).some(file => file.includes('/generated/')));
        assert(Object.hasOwn(scores, 'build/quality-gates.cjs'));
    } finally { fs.rmSync(folder, { recursive: true, force: true }); fs.rmSync(generated, { force: true }); }
});

test('Git base comparison blocks regenerated larger budgets and fails on an invalid base', () => {
    const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { execFileSync } = require('node:child_process');
    const { baselineChanges } = require('../../build/quality-gates.cjs');
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'inkelos-ratchet-git-'));
    const git = (...args) => execFileSync('git', args, { cwd: folder, stdio: 'pipe' });
    const write = (name, value) => fs.writeFileSync(path.join(folder, name), JSON.stringify(value));
    try {
        git('init', '--quiet');
        write('eslint-suppressions.json', { 'app/old.js': { 'no-undef': { count: 1 } } });
        write('fta-baseline.json', { version: 1, ftaVersion: '3.0.0', newFileLimit: 60, files: { 'app/old.js': 80 } });
        git('add', '.'); git('-c', 'user.name=Quality Test', '-c', 'user.email=quality@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + path.join(folder, 'no-hooks'), 'commit', '-qm', 'baseline');
        assert.deepEqual(baselineChanges('HEAD', folder), []);
        write('eslint-suppressions.json', { 'app/old.js': { 'no-undef': { count: 2 } } });
        write('fta-baseline.json', { version: 1, ftaVersion: '3.0.0', newFileLimit: 60, files: { 'app/old.js': 81, 'app/new.js': 70 } });
        assert.equal(baselineChanges('HEAD', folder).length, 3);
        assert.throws(() => baselineChanges('nonexistent-quality-base', folder));
    } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
