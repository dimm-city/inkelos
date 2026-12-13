const { it: test, afterEach } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Settings = require('../projectSettings.js');

const roots = [];
afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inky-settings-test-'));
    roots.push(root);
    return { root, main: path.join(root, 'night-shift.ink'), file: path.join(root, 'night-shift.settings.json') };
}

test('export narration and ZIP options default off and round-trip independently per project', () => {
    const { main, file } = fixture(), other = fixture();
    const defaults = Settings.webExport({}, main);
    assert.equal(defaults.generateNarration, false); assert.equal(defaults.zip, false);
    fs.writeFileSync(file, JSON.stringify({ custom: 42, webExport: { include: ['audio/**'], template: null } }));
    for (const enabled of [true, false]) {
        Settings.writeWebExport(main, { generateNarration: enabled, zip: enabled });
        const saved = Settings.webExport(Settings.read(main), main);
        assert.equal(saved.generateNarration, enabled); assert.equal(saved.zip, enabled);
        assert.deepEqual(saved.include, ['audio/**']); assert.equal(saved.template, null);
        assert.equal(Settings.read(main).custom, 42);
    }
    assert.equal(Settings.webExport(Settings.read(other.main), other.main).zip, false);
    const before = fs.readFileSync(file, 'utf8');
    for (const key of ['generateNarration', 'zip']) for (const value of [null, 'true', 1]) {
        assert.throws(() => Settings.writeWebExport(main, { [key]: value }), /boolean/);
        assert.equal(fs.readFileSync(file, 'utf8'), before);
    }
});

test('web preferences preserve authored settings and portable project paths', function() {
    const { root, main, file } = fixture();
    const existing = { customInkSnippets: [{ name: 'Example', ink: 'Text' }], instructionPrefix: '>>>', extra: 42, webExport: { authorOption: true } };
    fs.writeFileSync(file, JSON.stringify(existing));
    const value = { includeTemplate: true, include: ['media/**'], generateNarration: false, zip: false, template: path.join(root, 'template'), directory: path.join(root, 'web'), script: 'story.js' };
    Settings.writeWebExport(main, value);
    const saved = Settings.read(main);
    assert.deepEqual(saved, { ...existing, webExport: { authorOption: true, ...value, template: 'template', directory: 'web' } });
    assert.deepEqual(Settings.webExport(saved, main), value);
    const previousDirectory = process.cwd();
    fs.mkdirSync(path.join(root, 'nested'));
    try {
        process.chdir(path.join(root, 'nested'));
        Settings.writeWebExport(main, { template: null });
        assert.equal(Settings.read(main).webExport.directory, 'web');
    } finally { process.chdir(previousDirectory); }
    fs.rmdirSync(path.join(root, 'nested'));
    assert.deepEqual(fs.readdirSync(root), ['night-shift.settings.json']);
    const moved = path.join(root, 'moved/night-shift.ink');
    assert.equal(Settings.webExport(saved, moved).directory, path.join(root, 'moved/web'));
});

test('external template paths stay absolute and Classic can be explicitly selected', function() {
    const { root, main } = fixture();
    const external = path.join(path.dirname(root), 'external-template');
    Settings.writeWebExport(main, { template: external });
    assert.equal(Settings.read(main).webExport.template, external);
    Settings.writeWebExport(main, { template: null });
    assert.equal(Settings.webExport(Settings.read(main), main).template, null);
});

test('malformed or non-object settings are never overwritten', function() {
    const { main, file } = fixture();
    for (const content of ['{not JSON', '[]', 'null', '42']) {
        fs.writeFileSync(file, content);
        assert.throws(() => Settings.writeWebExport(main, { template: null }));
        assert.equal(fs.readFileSync(file, 'utf8'), content);
    }
});

test('read-only and symlinked settings preserve the existing bytes', function() {
    const { root, main, file } = fixture();
    fs.writeFileSync(file, '{"extra":42}');
    fs.chmodSync(file, 0o444);
    try {
        // Windows reports EPERM; POSIX reports EACCES for the same read-only file.
        assert.throws(() => Settings.writeWebExport(main, { template: null }), error => ['EACCES', 'EPERM'].includes(error.code));
        assert.equal(fs.readFileSync(file, 'utf8'), '{"extra":42}');
    } finally { fs.chmodSync(file, 0o644); }
    fs.unlinkSync(file);
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, '{"extra":42}');
    try { fs.symlinkSync(outside, file); }
    catch (error) { if (error.code === 'EPERM') { this.skip('Symlinks require permission on this host.'); return; } throw error; }
    assert.throws(() => Settings.writeWebExport(main, { template: null }), /regular file/);
    assert.equal(fs.readFileSync(outside, 'utf8'), '{"extra":42}');
});

test('missing settings reset preferences and invalid web targets are rejected', function() {
    const { main, file } = fixture();
    assert.deepEqual(Settings.read(main), {});
    assert.deepEqual(Settings.webExport({}, main), { includeTemplate: true, include: ['media/**'], generateNarration: false, zip: false });
    for (const webExport of [null, [], { template: 123 }, { directory: '' }, { script: '../story.js' }, { script: 'index.html' }]) {
        assert.throws(() => Settings.webExport({ webExport }, main));
    }
    assert.throws(() => Settings.writeWebExport(main, { script: '../story.js' }));
    assert.equal(fs.existsSync(file), false);
});

test('Story Map positions round-trip without changing source or other settings', () => {
    const { main, file } = fixture();
    fs.writeFileSync(file, JSON.stringify({ instructionPrefix: '>>>', webExport: { template: null }, extra: 42 }));
    const positions = { 'chapter.ink#shop': { x: 0, y: -150.5 } };
    Settings.writeStoryMap(main, positions);
    assert.deepEqual(Settings.storyMap(Settings.read(main)), positions);
    assert.equal(Settings.read(main).extra, 42);
    Settings.writeWebExport(main, { directory: null });
    assert.deepEqual(Settings.storyMap(Settings.read(main)), positions);
    const saved = fs.readFileSync(file, 'utf8');
    assert.throws(() => Settings.writeStoryMap(main, { bad: { x: NaN, y: 0 } }), /position/i);
    assert.equal(fs.readFileSync(file, 'utf8'), saved);
});

test('Story Map presentation survives layout/export updates and rejects invalid view settings', () => {
    const { main, file } = fixture();
    const positions = { 'chapter.ink#shop': { x: 10, y: 20 } };
    const view = { collapsed: ['chapter.ink#shop'], leftChoices: ['chapter.ink:choice:20'], functionsExpanded: true };
    assert.deepEqual(Settings.storyMapView({}), { collapsed: [], leftChoices: [], functionsExpanded: false });
    Settings.writeStoryMap(main, positions, view);
    assert.deepEqual(Settings.storyMapView(Settings.read(main)), view);
    Settings.writeStoryMap(main, {});
    Settings.writeWebExport(main, { directory: null });
    assert.deepEqual(Settings.storyMapView(Settings.read(main)), view);
    const saved = fs.readFileSync(file, 'utf8');
    for (const invalid of [null, [], { collapsed: [123] }, { leftChoices: 'left' }, { functionsExpanded: 'yes' }]) {
        assert.throws(() => Settings.writeStoryMap(main, positions, invalid), /presentation/i);
        assert.equal(fs.readFileSync(file, 'utf8'), saved);
    }
});

test('web export flags and copy globs default simply and preserve explicit choices', () => {
    const { main, file } = fixture();
    const defaults = { includeTemplate: true, include: ['media/**'], generateNarration: false, zip: false };
    assert.deepEqual(Settings.webExport({}, main), defaults);
    fs.writeFileSync(file, JSON.stringify({ extra: 42, storyMap: { positions: {} }, webExport: { custom: true } }));
    const value = { includeTemplate: false, include: ['audio/**', 'story-assets.json'] };
    Settings.writeWebExport(main, value); Settings.writeWebExport(main, { template: null });
    const saved = Settings.read(main);
    assert.deepEqual(Settings.webExport(saved, main), { ...defaults, ...value, template: null });
    assert.equal(saved.extra, 42); assert.deepEqual(saved.storyMap, { positions: {} }); assert.equal(saved.webExport.custom, true);
    const previous = fs.readFileSync(file, 'utf8');
    for (const invalid of [{ includeTemplate: null }, { include: 'media/**' }, { include: [1] }, { include: ['../private/**'] }]) {
        assert.throws(() => Settings.writeWebExport(main, invalid));
        assert.equal(fs.readFileSync(file, 'utf8'), previous);
    }
    Settings.writeWebExport(main, { include: [] }); assert.deepEqual(Settings.webExport(Settings.read(main), main).include, []);
});


test('narration policy is project-owned, validated and preserves export and unrelated settings', () => {
    const { main, file } = fixture();
    assert.deepEqual(Settings.narration({}), { onSave: 'ask' });
    fs.writeFileSync(file, JSON.stringify({ webExport: { includeTemplate: false, include: [] }, custom: 42 }));
    Settings.writeNarration(main, { onSave: 'automatic' });
    assert.equal(Settings.narration(Settings.read(main)).onSave, 'automatic');
    Settings.writeWebExport(main, { script: 'story.js' });
    assert.equal(Settings.narration(Settings.read(main)).onSave, 'automatic');
    assert.equal(Settings.read(main).custom, 42);
    assert.equal(Settings.webExport(Settings.read(main), main).includeTemplate, false);
    const before = fs.readFileSync(file, 'utf8');
    assert.throws(() => Settings.writeNarration(main, { onSave: 'sometimes' }), /onSave/);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    Settings.writeNarration(main, { onSave: 'manual' }); assert.equal(Settings.narration(Settings.read(main)).onSave, 'manual');
});

test('on Windows a save retries a rename that another handle briefly blocks', function() {
    const { main, file } = fixture();
    const rename = fs.renameSync, platform = Object.getOwnPropertyDescriptor(process, 'platform');
    let blocked = 0;
    fs.renameSync = (...args) => {
        if (!blocked++) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
        return rename(...args);
    };
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try { Settings.writeWebExport(main, { zip: true }); }
    finally { fs.renameSync = rename; Object.defineProperty(process, 'platform', platform); }
    assert.equal(blocked, 2);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).webExport.zip, true);
});
