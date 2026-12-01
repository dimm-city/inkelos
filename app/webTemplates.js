const fs = require('fs');
const path = require('path');

// Templates are static web files. No template code is run by the exporter.
async function validateDirectory(directory) {
    const resolved = await fs.promises.realpath(directory);
    try {
        if( !(await fs.promises.stat(path.join(resolved, 'index.html'))).isFile() ) throw new Error('The template folder must contain index.html.');
    } catch(error) {
        if( error.code == 'ENOENT' ) throw new Error('Choose a template folder containing index.html. Extract downloaded ZIP files first.');
        throw error;
    }
    for( const generated of ['story.js', 'ink.js'] ) {
        try {
            await fs.promises.lstat(path.join(resolved, generated));
        } catch(error) {
            if( error.code == 'ENOENT' ) continue;
            throw error;
        }
        throw new Error(`The template must not contain generated file ${generated}.`);
    }
    return resolved;
}

function listDirectories(directory) {
    let entries;
    try {
        entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch(error) {
        if( error.code == 'ENOENT' ) return [];
        throw error;
    }
    return entries.filter(entry => {
        if( !entry.isDirectory() && !entry.isSymbolicLink() ) return false;
        try {
            return fs.statSync(path.join(directory, entry.name, 'index.html')).isFile();
        } catch(error) {
            if( error.code == 'ENOENT' || error.code == 'ENOTDIR' ) return false;
            throw error;
        }
    }).map(entry => path.join(directory, entry.name)).sort();
}

function contains(parent, child) {
    const relative = path.relative(parent, child);
    return relative == '' || (relative != '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

async function rejectDestinationSymlink(file) {
    try {
        if( (await fs.promises.lstat(file)).isSymbolicLink() ) {
            throw new Error(`Export destination symlinks are not supported: ${file}`);
        }
    } catch(error) {
        if( error.code != 'ENOENT' ) throw error;
    }
}
// Resolve before copying so a bad match cannot replace a working story first.
async function includeFiles(source, destination, patterns, excluded = destination) {
    const files = [];
    if (!source || !patterns.length) return files;
    for await (const entry of fs.promises.glob(patterns, { cwd: source,
        exclude: entry => contains(excluded, path.resolve(source, entry)) })) {
        const file = path.resolve(source, entry), relative = path.relative(source, file);
        if (!contains(source, file)) throw new Error('Export includes must stay inside the project.');
        let from = source, to = destination;
        for (const part of relative.split(path.sep)) {
            from = path.join(from, part); to = path.join(to, part);
            if ((await fs.promises.lstat(from)).isSymbolicLink()) throw new Error('Export source symlinks are not supported: ' + relative);
            await rejectDestinationSymlink(to);
        }
        const stat = await fs.promises.lstat(file);
        if (stat.isDirectory()) continue;
        if (!stat.isFile()) throw new Error('Unsupported export file: ' + relative);
        await fs.promises.access(file, fs.constants.R_OK);
        files.push({ relative: relative.split(path.sep).join('/'), file });
    }
    return files;
}
async function copyDirectory(source, destination, generatedFiles = []) {
    source = await fs.promises.realpath(source);
    const checkDestination = target => {
        if( contains(source, target) || contains(target, source) ) {
            throw new Error('Export to a separate folder outside the template folder.');
        }
    };
    checkDestination(path.resolve(destination));
    await rejectDestinationSymlink(path.resolve(destination));
    await fs.promises.mkdir(destination, { recursive: true });
    checkDestination(await fs.promises.realpath(destination));

    for( const file of generatedFiles ) {
        await rejectDestinationSymlink(path.join(destination, file));
    }

    // Individual file copies also work inside Electron's ASAR archive.
    async function copy(relative = '') {
        for( const name of await fs.promises.readdir(path.join(source, relative)) ) {
            const file = path.join(relative, name);
            const from = path.join(source, file);
            const to = path.join(destination, file);
            const stat = await fs.promises.lstat(from);
            if( stat.isSymbolicLink() ) throw new Error(`Template symlinks are not supported: ${file}`);
            await rejectDestinationSymlink(to);
            if( stat.isDirectory() ) {
                await fs.promises.mkdir(to, { recursive: true });
                await copy(file);
            } else if( stat.isFile() ) {
                if( file != 'index.html' ) await fs.promises.copyFile(from, to);
            } else {
                throw new Error(`Unsupported template file: ${file}`);
            }
        }
    }
    await copy();
}

// Publish index.html last so an incomplete import never appears in the library.
async function importDirectory(source, library, { skipExisting = false } = {}) {
    const name = path.basename(path.resolve(source));
    source = await validateDirectory(source);
    await fs.promises.mkdir(library, { recursive: true });
    let destination;
    for( let suffix = 1; ; suffix++ ) {
        destination = path.join(library, name + (suffix > 1 ? ` (${suffix})` : ''));
        try {
            await fs.promises.mkdir(destination);
            break;
        } catch(error) {
            if( error.code != 'EEXIST' ) throw error;
            if( skipExisting ) return destination;
        }
    }
    try {
        await copyDirectory(source, destination);
        await fs.promises.copyFile(path.join(source, 'index.html'), path.join(destination, 'index.html'));
        return destination;
    } catch(error) {
        await fs.promises.rm(destination, { recursive: true, force: true });
        throw error;
    }
}

async function installBundledTemplates(source, library) {
    for( const directory of listDirectories(source) ) {
        if( path.basename(directory) !== 'classic' ) {
            await importDirectory(directory, library, { skipExisting: true });
        }
    }
}

module.exports = { validateDirectory, listDirectories, copyDirectory, importDirectory, installBundledTemplates, rejectDestinationSymlink, contains, includeFiles };
