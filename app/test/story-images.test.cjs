const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Compiler } = require('inkjs/full');
const { imageReferences, validateImagePath } = require('../storyImages');
const { resolveStoryImages, copyStoryImages, registerStoryImageHandlers } = require('../main-process/storyImages');

test('image references come from compiled Ink tags across branches, not prose or comments', () => {
    const content = new Compiler('# background: media/city.png\n-> start\n=== start ===\n# IMAGE: media/room.webp\nThe text says IMAGE: missing.png.\n* [Next] -> other\n=== other ===\n# image: media/room.webp\nOther.\n-> END\n').Compile().ToJson();
    assert.deepEqual(imageReferences(JSON.parse(content)), ['media/city.png', 'media/room.webp']);
    assert.throws(() => imageReferences(JSON.parse(new Compiler('VAR image = "room.png"\n# IMAGE: {image}\nText.\n-> END\n').Compile().ToJson())), /literal/i);
    for (const value of ['../secret.png', '/tmp/pic.png', 'https://a/b.png', 'media/../pic.png', 'media/a\\b.png', 'media/a.svg', 'media/a.png?x', 'media/a{b}.png']) {
        assert.throws(() => validateImagePath(value), /image/i, value);
    }
    assert.equal(validateImagePath('media/夜 rain.png'), 'media/夜 rain.png');
});

async function fixture(run) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkelos-images-'));
    const source = path.join(root, 'project'), template = path.join(root, 'template'), output = path.join(root, 'output');
    for (const directory of [source, template, output]) await fs.mkdir(directory);
    try { await run({ root, source, template, output }); }
    finally { await fs.rm(root, { recursive: true, force: true }); }
}
test('export copies only referenced project images and permits existing template images', () => fixture(async f => {
    await fs.mkdir(path.join(f.source, 'media'));
    await fs.writeFile(path.join(f.source, 'media/room.png'), 'project image');
    await fs.writeFile(path.join(f.source, 'media/private.png'), 'unreferenced');
    await fs.writeFile(path.join(f.template, 'cover.png'), 'template cover');
    const content = JSON.parse(new Compiler('# background: cover.png\n# IMAGE: media/room.png\nHello.\n-> END\n').Compile().ToJson());
    const images = await resolveStoryImages(content, f.source, f.template);
    await copyStoryImages(images, f.output);
    assert.equal(await fs.readFile(path.join(f.output, 'media/room.png'), 'utf8'), 'project image');
    assert.equal(await fs.readFile(path.join(f.output, 'cover.png'), 'utf8'), 'template cover');
    await assert.rejects(fs.stat(path.join(f.output, 'media/private.png')), /ENOENT/);
    await fs.unlink(path.join(f.source, 'media/room.png'));
    await assert.rejects(resolveStoryImages(content, f.source, f.template), /media\/room.png/);
}));
test('source and destination image symlinks never read or overwrite unrelated files', () => fixture(async f => {
    const outside = path.join(f.root, 'outside.png'); await fs.writeFile(outside, 'private');
    await fs.mkdir(path.join(f.source, 'media'));
    await fs.symlink(outside, path.join(f.source, 'media/pic.png'));
    const content = JSON.parse(new Compiler('# IMAGE: media/pic.png\nText.\n-> END\n').Compile().ToJson());
    await assert.rejects(resolveStoryImages(content, f.source, f.template), /symlink/i);
    await fs.unlink(path.join(f.source, 'media/pic.png'));
    await fs.writeFile(path.join(f.source, 'media/pic.png'), 'image');
    const images = await resolveStoryImages(content, f.source, f.template);
    await fs.symlink(f.root, path.join(f.output, 'media'));
    await assert.rejects(copyStoryImages(images, f.output), /symlink/i);
    assert.equal(await fs.readFile(outside, 'utf8'), 'private');
}));
test('the image picker imports beside saved source, preserves duplicates and rejects subframes', () => fixture(async f => {
    const picked = path.join(f.root, 'Rain #1.png'); await fs.writeFile(picked, 'chosen');
    const contents = { mainFrame: {} }, handlers = new Map(), win = { mainInkAbsPath: path.join(f.source, 'story.ink'), browserWindow: {} };
    let canceled = false;
    registerStoryImageHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
        windows: { withWebContents: sender => sender === contents ? win : null },
        dialog: { showOpenDialog: async () => ({ canceled, filePaths: [picked] }) }
    });
    const choose = handlers.get('choose-story-image'), event = { sender: contents, senderFrame: contents.mainFrame };
    const first = await choose(event), second = await choose(event);
    assert.match(first, /^media\//); assert.notEqual(first, second);
    assert(!first.includes('#')); assert.equal(await fs.readFile(path.join(f.source, first), 'utf8'), 'chosen');
    await assert.rejects(choose({ ...event, senderFrame: {} }), /project window/i);
    canceled = true; assert.equal(await choose(event), null);
    win.mainInkAbsPath = null; await assert.rejects(choose(event), /save/i);
}));
