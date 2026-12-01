const fs = require('fs').promises;
const { constants } = require('fs');
const path = require('path');
const { imageExtensions, validateImagePath, imageReferences } = require('../storyImages');
const { rejectDestinationSymlink } = require('../webTemplates');

async function localImage(root, relative) {
    let current = root;
    for (const part of relative.split('/')) {
        current = path.join(current, part);
        if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('Image symlinks are not supported: ' + relative);
    }
    if (!(await fs.stat(current)).isFile()) throw new Error('Not an image file: ' + relative);
    return current;
}
async function resolveStoryImages(content, source, template) {
    const images = [];
    for (const relative of imageReferences(content)) {
        let file;
        try { if (source) file = await localImage(source, relative); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (!file) {
            try { file = await localImage(template, relative); }
            catch (error) {
                if (error.code !== 'ENOENT') throw error;
                throw new Error('Image not found beside the main Ink file or in the template: ' + relative);
            }
        }
        images.push({ relative, file });
    }
    return images;
}
async function copyStoryImages(images, directory) {
    await rejectDestinationSymlink(directory);
    await fs.mkdir(directory, { recursive: true });
    for (const { relative, file } of images) {
        let target = directory;
        for (const part of relative.split('/').slice(0, -1)) {
            target = path.join(target, part);
            await rejectDestinationSymlink(target);
            await fs.mkdir(target, { recursive: true });
        }
        target = path.join(directory, relative);
        await rejectDestinationSymlink(target);
        await fs.copyFile(file, target);
    }
}
function registerStoryImageHandlers(ipcMain, { windows, dialog }) {
    ipcMain.handle('choose-story-image', async event => {
        const win = windows.withWebContents(event.sender);
        if (!win || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Choose images from a project window.');
        const filename = win.mainInkAbsPath;
        if (!filename) throw new Error('Save the story before choosing an image.');
        const root = path.dirname(filename);
        const result = await dialog.showOpenDialog(win.browserWindow, {
            title: 'Choose story image', defaultPath: root, properties: ['openFile'],
            filters: [{ name: 'Images', extensions: imageExtensions }]
        });
        if (result.canceled) return null;
        if (win.mainInkAbsPath !== filename) throw new Error('The project changed. Choose the image again.');
        const selected = result.filePaths[0], relative = path.relative(root, selected).split(path.sep).join('/');
        if (!relative.startsWith('../') && !path.isAbsolute(relative)) {
            validateImagePath(relative); await localImage(root, relative); return relative;
        }
        const extension = path.extname(selected).toLowerCase();
        validateImagePath('image' + extension);
        if (!(await fs.lstat(selected)).isFile()) throw new Error('Choose a regular image file.');
        const media = path.join(root, 'media');
        await rejectDestinationSymlink(media); await fs.mkdir(media, { recursive: true });
        const name = path.basename(selected, path.extname(selected)).replace(/[^\p{L}\p{N}._ -]/gu, '-').replace(/^\.+/, '') || 'image';
        for (let suffix = 1; ; suffix++) {
            const imported = name + (suffix > 1 ? ` (${suffix})` : '') + extension;
            try {
                await fs.copyFile(selected, path.join(media, imported), constants.COPYFILE_EXCL);
                return 'media/' + imported;
            } catch (error) { if (error.code !== 'EEXIST') throw error; }
        }
    });
}
module.exports = { resolveStoryImages, copyStoryImages, registerStoryImageHandlers };
