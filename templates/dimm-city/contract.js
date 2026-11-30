/* Shared by the packager and browser: Ink tag strings are a project contract. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./narrationMetadata.js'));
  else root.DimmInkContract = factory(root.InkNarrationMetadata);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (narration) {
  'use strict';
  function tags(values) {
    const result = Object.create(null);
    for (const raw of values) {
      if (typeof raw !== 'string') throw new Error('Ink tags must be strings.');
      const at = raw.indexOf(':');
      const key = (at < 0 ? raw : raw.slice(0, at)).trim().toLowerCase();
      if (key) result[key] = at < 0 ? '' : raw.slice(at + 1).trim();
    }
    return result;
  }
  function line(text, values) {
    const meta = tags(values);
    return { text: text.trim(), tags: [...values], id: meta.id || '', speaker: meta.speaker || 'Narrator', ...(meta.voice ? { voice: meta.voice } : {}) };
  }
  // Use the pinned Ink runtime's emitted objects, not the next instruction:
  // Continue may already have diverted elsewhere or reached END. Scope tags
  // are defaults; they must not become overrides on a later sibling's line.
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
    if (!narrationCatalogs.has(root)) narrationCatalogs.set(root, narration.catalog(story.globalTags || []));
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
    const resolved = narration.resolve(context, own);
    // Save/rewind transcripts already persist these tag strings. Normalize the
    // resolved fields there as well, so restoring does not lose inheritance.
    const values = (story.currentTags || []).filter(value => !Object.keys(tags([value])).some(key => ['speaker', 'voice'].includes(key)));
    values.push('speaker: ' + resolved.speaker);
    if (resolved.voice) values.push('voice: ' + resolved.voice);
    return line(story.currentText || '', values);
  }
  function context(lines, position) {
    const result = { scene: 'The city is listening', scene_description: '', image: '', alt: '', decision_context: 'The next move is yours.', ending_title: 'A mark on the city', ending_description: 'This route is complete.' };
    for (let i = 0; i <= Math.min(position, lines.length - 1); i++) {
      const meta = tags(lines[i].tags);
      if (meta.scene && meta.scene !== result.scene) {
        result.scene_description = ''; result.image = ''; result.alt = '';
        result.decision_context = 'The next move is yours.';
      }
      for (const key of Object.keys(result)) if (Object.hasOwn(meta, key)) result[key] = meta[key];
    }
    return result;
  }
  function createStory(Story, content, seed = 1) {
    const story = new Story(content);
    story.state.storySeed = seed;
    story.state.previousRandom = 0;
    story.onError = message => { throw new Error(message); };
    return story;
  }
  return { tags, line, readLine, context, createStory };
});
