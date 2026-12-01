const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { ZipFile } = require('yazl');
const { rejectDestinationSymlink } = require('../webTemplates');

async function checkTarget(target) {
    await rejectDestinationSymlink(path.dirname(target));
    await rejectDestinationSymlink(target);
}

// Stream a fresh export to a sibling temporary file before replacing the ZIP.
async function zipDirectory(directory, target) {
    await checkTarget(target);
    const entries = await fs.promises.readdir(directory, { recursive: true, withFileTypes: true });
    if (entries.some(entry => !entry.isFile() && !entry.isDirectory())) throw new Error('ZIP exports support only regular files and folders, not symlinks.');
    const temporary = target + '.' + require('crypto').randomUUID() + '.tmp';
    const archive = new ZipFile();
    archive.on('error', error => archive.outputStream.destroy(error));
    try {
        const writing = pipeline(archive.outputStream, fs.createWriteStream(temporary, { flags: 'wx' }));
        for (const entry of entries.filter(entry => entry.isFile())) {
            const file = path.join(entry.parentPath, entry.name);
            archive.addFile(file, path.relative(directory, file).split(path.sep).join('/'));
        }
        archive.end();
        await writing;
        await checkTarget(target);
        await fs.promises.rename(temporary, target);
    } finally {
        archive.outputStream.destroy();
        await fs.promises.rm(temporary, { force: true });
    }
}

module.exports = { zipDirectory };
