// Image tags are standard Ink metadata, with project-relative local image paths.
const imageExtensions = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'];
function validateImagePath(value) {
    if (typeof value !== 'string' || !value || /[\\:#?{}\[\]\r\n\0]/.test(value) ||
        value.split('/').some(part => !part || part === '.' || part === '..') ||
        !imageExtensions.includes(value.split('.').at(-1).toLowerCase())) {
        throw new Error('Use a local image path relative to the main Ink file (PNG, JPEG, WebP, GIF or AVIF).');
    }
    return value;
}
function imageReferences(content) {
    const paths = new Set();
    function tag(value, literal = true) {
        const match = value.match(/^\s*(?:background|image)\s*:\s*(.*?)\s*$/i);
        if (!match) return;
        if (!literal) throw new Error('Image tags must use a literal local image path.');
        if (match[1]) paths.add(validateImagePath(match[1]));
    }
    function visit(value) {
        if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i++) {
                if (value[i] === '#') {
                    let text = '', literal = true;
                    while (++i < value.length && value[i] !== '/#') {
                        if (typeof value[i] === 'string' && value[i].startsWith('^')) text += value[i].slice(1);
                        else literal = false;
                    }
                    tag(text, literal);
                } else visit(value[i]);
            }
        } else if (value && typeof value === 'object') {
            if (typeof value['#'] === 'string') tag(value['#']); // Older compiled Ink tags.
            for (const child of Object.values(value)) visit(child);
        }
    }
    visit(content);
    return [...paths];
}
module.exports = { imageExtensions, validateImagePath, imageReferences };
