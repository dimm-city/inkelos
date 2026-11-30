// Source metadata shared by the authoring controls and compatible Ink players.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.InkNarrationMetadata = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    function singleLine(value) { return typeof value === 'string' && !/[\r\n\0]/.test(value); }
    function validateCatalog({ voices, characters }) {
        if (!Array.isArray(voices) || voices.some(value => !singleLine(value) || !value.trim()) ||
            !Array.isArray(characters) || characters.some(value => !value || !singleLine(value.name) || !value.name.trim() || !singleLine(value.voice))) {
            throw new Error('Enter character names and voice IDs on a single line.');
        }
        if (new Set(characters.map(value => value.name)).size !== characters.length) throw new Error('Duplicate character names in story settings.');
        return { voices: [...new Set(voices)], characters };
    }
    function catalog(values) {
        const voices = [], characters = [];
        for (const value of values) {
            const at = value.indexOf(':'), key = value.slice(0, at).trim().toLowerCase(), text = value.slice(at + 1).trim();
            if (at < 0) continue;
            if (key === 'voice_option' && text) voices.push(text);
            if (key === 'character_voice') {
                let pair;
                try { pair = JSON.parse(text); } catch { throw new Error('Use character_voice: ["Character", "voice-id"] in story metadata.'); }
                if (!Array.isArray(pair) || pair.length !== 2) throw new Error('A character voice needs a name and a voice ID.');
                characters.push({ name: pair[0], voice: pair[1] });
            }
        }
        return validateCatalog({ voices, characters });
    }
    function resolve(context, own = {}) {
        const speaker = own.speaker || context.speaker || 'Narrator';
        const character = context.characters?.find(value => value.name === speaker);
        const voice = own.voice || context.sectionVoice || character?.voice || context.storyVoice || '';
        const voiceOrigin = own.voice ? 'Paragraph override' : context.sectionVoice ? (context.sectionLabel || 'Section') + ' default' : character?.voice ? 'Character: ' + speaker : 'Story default';
        return { speaker, voice, voiceOrigin };
    }
    return { catalog, validateCatalog, resolve };
});
