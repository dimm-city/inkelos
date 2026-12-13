const fs = require('fs');
const path = require('path');

function filename(mainInkPath) {
    return mainInkPath.replace(/\.ink$/, '') + '.settings.json';
}

function read(mainInkPath) {
    let settings;
    try {
        settings = JSON.parse(fs.readFileSync(filename(mainInkPath), 'utf8'));
    } catch(error) {
        if( error.code == 'ENOENT' ) return {};
        throw error;
    }
    if( !settings || typeof settings != 'object' || Array.isArray(settings) ) {
        throw new Error('The project settings must contain a JSON object.');
    }
    return settings;
}

function exportFlag(saved, key, fallback) {
    if (saved[key] === undefined) return fallback;
    if (typeof saved[key] !== 'boolean') throw new Error(`webExport.${key} must be a boolean.`);
    return saved[key];
}

function webExport(settings, mainInkPath) {
    const result = { includeTemplate: true, include: ['media/**'], generateNarration: false, zip: false };
    const saved = settings.webExport;
    if( saved === undefined ) return result;
    if( !saved || typeof saved != 'object' || Array.isArray(saved) ) {
        throw new Error('webExport must contain a JSON object.');
    }
    for (const key of ['includeTemplate', 'generateNarration', 'zip']) {
        result[key] = exportFlag(saved, key, result[key]);
    }
    if (saved.include !== undefined) {
        if (!Array.isArray(saved.include) || saved.include.some(pattern => typeof pattern !== 'string' || !pattern.trim() ||
            /[\\:\x00-\x1f]/.test(pattern) || path.isAbsolute(pattern) || pattern.startsWith('!') || pattern.split(/[/{},()|]/).includes('..'))) {
            throw new Error('webExport.include must be an array of project-relative glob patterns using / separators.');
        }
        result.include = [...saved.include];
    }
    for( const key of ['template', 'directory', 'script'] ) {
        const value = saved[key];
        if( value === undefined ) continue;
        if( value !== null && (typeof value != 'string' || !value) ) {
            throw new Error(`webExport.${key} must be a path or null.`);
        }
        if( key == 'script' ) {
            if( value && (/[\\/]/.test(value) || !value.endsWith('.js')) ) {
                throw new Error('webExport.script must be a JavaScript filename.');
            }
            result[key] = value;
        } else {
            result[key] = value ? path.resolve(path.dirname(mainInkPath), value) : null;
        }
    }
    return result;
}

function writeWebExport(mainInkPath, value) {
    const settings = read(mainInkPath);
    const existing = webExport(settings, mainInkPath);
    const saved = { ...settings.webExport, ...existing, ...value };
    for( const key of ['template', 'directory'] ) {
        if( !saved[key] ) continue;
        const relative = path.relative(path.dirname(mainInkPath), saved[key]);
        if( relative != '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative) ) {
            saved[key] = relative || '.';
        }
    }
    settings.webExport = saved;
    webExport(settings, mainInkPath);
    return write(mainInkPath, settings);
}

// On Windows another handle (an antivirus scan, a reader) can briefly block replacing the file. Retry for up
// to about a second, as write-file-atomic and graceful-fs do, before reporting the failure.
function renameBlocked(from, to) {
    for (let attempt = 1; ; attempt++) {
        try { return fs.renameSync(from, to); }
        catch(error) {
            if( process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === 10 ) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 20);
        }
    }
}

function write(mainInkPath, settings) {
    const file = filename(mainInkPath);
    let mode = 0o644;
    try {
        const stat = fs.lstatSync(file);
        if( !stat.isFile() ) throw new Error('The project settings must be a regular file.');
        fs.accessSync(file, fs.constants.W_OK);
        mode = stat.mode & 0o777;
    } catch(error) {
        if( error.code != 'ENOENT' ) throw error;
    }
    const temporary = file + '.' + require('crypto').randomUUID() + '.tmp';
    try {
        fs.writeFileSync(temporary, JSON.stringify(settings, null, 4) + '\n', { flag: 'wx', mode });
        renameBlocked(temporary, file);
    } finally {
        fs.rmSync(temporary, { force: true });
    }
    return settings;
}

function storyMap(settings) {
    const positions = settings.storyMap?.positions;
    if (positions === undefined) return {};
    if (!positions || typeof positions !== 'object' || Array.isArray(positions)) throw new Error('Story Map positions must be an object.');
    for (const position of Object.values(positions)) {
        if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error('Invalid Story Map position.');
    }
    return positions;
}

function storyMapView(settings) {
    const view = settings.storyMap?.presentation;
    if (view === undefined) return { collapsed: [], leftChoices: [], functionsExpanded: false };
    if (!view || typeof view !== 'object' || Array.isArray(view) ||
        ['collapsed', 'leftChoices'].some(key => view[key] !== undefined && (!Array.isArray(view[key]) || view[key].some(id => typeof id !== 'string'))) ||
        (view.functionsExpanded !== undefined && typeof view.functionsExpanded !== 'boolean')) throw new Error('Invalid Story Map presentation settings.');
    return { ...view, collapsed: view.collapsed || [], leftChoices: view.leftChoices || [], functionsExpanded: view.functionsExpanded ?? false };
}

function writeStoryMap(mainInkPath, positions, presentation) {
    const settings = read(mainInkPath);
    settings.storyMap = { ...settings.storyMap, positions, ...(presentation !== undefined ? { presentation } : {}) };
    storyMap(settings);
    storyMapView(settings);
    return write(mainInkPath, settings);
}

function narration(settings) {
    const saved = settings.narration;
    if (saved !== undefined && (!saved || typeof saved !== 'object' || Array.isArray(saved))) throw Error('narration must contain a JSON object.');
    const onSave = saved?.onSave === undefined ? 'ask' : saved.onSave;
    if (!['manual', 'ask', 'automatic'].includes(onSave)) throw Error('narration.onSave must be manual, ask or automatic.');
    return { onSave };
}
function writeNarration(mainInkPath, value) {
    const settings = read(mainInkPath);
    settings.narration = { ...settings.narration, ...value }; narration(settings);
    return write(mainInkPath, settings);
}

module.exports = { narration, writeNarration, filename, read, webExport, writeWebExport, storyMap, storyMapView, writeStoryMap };
