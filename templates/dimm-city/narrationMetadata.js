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
  function tags(values) {
    const result = {};
    for (const raw of values) {
      const at = raw.indexOf(':');
      result[(at < 0 ? raw : raw.slice(0, at)).trim().toLowerCase()] = at < 0 ? '' : raw.slice(at + 1).trim();
    }
    return result;
  }
  function line(text, values) {
    const meta = tags(values);
    return { text: text.trim(), tags: [...values], id: meta.id || '', speaker: meta.speaker || 'Narrator', voice: meta.voice || '', narration: meta.narration || '' };
  }
  const narrationHeads = new WeakMap();
  const narrationCatalogs = new WeakMap();
  function readLine(story) {
    const root = story.mainContentContainer, stream = story.state.outputStream;
    function scopes(object) {
      const ancestry = [];
      for (let item = object; item && item !== root; item = item.parent) ancestry.unshift(item);
      const knot = ancestry.find(item => item.parent === root && item.name && root.namedContent.get(item.name) === item);
      // Ink's generated weave/choice container names contain '-' (c-0/g-0),
      // which is not legal in an authored knot/stitch identifier.
      const stitch = knot && ancestry.find(item => item.parent === knot && item.name && !item.name.includes('-'));
      return [root, knot, stitch].filter(Boolean);
    }
    function head(scope) {
      if (narrationHeads.has(scope)) return narrationHeads.get(scope);
      let container = scope;
      while (container.content[0]?.content && !container.content[0].name) container = container.content[0];
      const starts = new Set(); let inside = false;
      for (const item of container.content) {
        if (item.commandType === 24) { starts.add(item); inside = true; } // Ink BeginTag
        else if (item.commandType === 25) inside = false; // Ink EndTag
        else if (!inside) break;
      }
      const values = starts.size ? tags(story.TagsForContentAtPath(container.path.toString()) || []) : {};
      const result = { starts, values }; narrationHeads.set(scope, result); return result;
    }
    const origin = [...stream].reverse().find(item => item.parent)?.parent || story.state.previousPointer.container || story.state.currentPointer.container;
    if (!narrationCatalogs.has(root)) narrationCatalogs.set(root, catalog(story.globalTags || []));
    const globals = head(root).values;
    const context = { speaker: globals.speaker || 'Narrator', storyVoice: globals.voice || '', characters: narrationCatalogs.get(root).characters };
    for (const scope of scopes(origin).slice(1)) {
      const defaults = head(scope).values;
      if (defaults.speaker) context.speaker = defaults.speaker;
      if (defaults.voice) context.sectionVoice = defaults.voice;
    }
    const own = {};
    const assign = meta => { for (const key of ['speaker', 'voice']) if (meta[key]) own[key] = meta[key]; };
    let value = '', inside = false, isDefault = false;
    for (const item of stream) {
      if (item.commandType === 24) {
        value = ''; inside = true; isDefault = scopes(item).some(scope => head(scope).starts.has(item));
      } else if (item.commandType === 25) {
        if (inside && !isDefault) assign(tags([value]));
        inside = false;
      } else if (inside && typeof item.value === 'string') value += item.value;
      else if (typeof item.text === 'string') assign(tags([item.text])); // evaluated choice tags
    }
    const resolved = resolve(context, own);
    // Save/rewind transcripts already persist these tag strings. Normalize the
    // resolved fields there as well, so restoring does not lose inheritance.
    const values = (story.currentTags || []).filter(value => !Object.keys(tags([value])).some(key => ['speaker', 'voice'].includes(key)));
    values.push('speaker: ' + resolved.speaker);
    if (resolved.voice) values.push('voice: ' + resolved.voice);
    return line(story.currentText || '', values);
  }
    return { catalog, validateCatalog, resolve, readLine };
});
