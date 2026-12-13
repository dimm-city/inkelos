const fs = require('node:fs/promises');

// Writes a project file the way the app saves (a temporary file, then a rename), so the app's watcher never
// reads it half written.
async function writeAtomic(file, text) {
    const temp = file + '.' + process.pid + '.tmp';
    await fs.writeFile(temp, text);
    await fs.rename(temp, file);
}
module.exports = { writeAtomic };
