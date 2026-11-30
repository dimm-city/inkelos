const { catalog } = require('../narrationMetadata');
const { editCatalog } = require('./inkNarration');

function storySettings(nodes) {
    const root = nodes.find(node => node.kind === 'Story entry');
    if (!root) return null;
    const saved = catalog(root.tags.map(tag => tag.key + ': ' + tag.value));
    const options = root.narrationOptions || { voices: [], speakers: [] };
    const usedCharacters = [...new Set(nodes.filter(node => node.file && node.kind !== 'Function').flatMap(node => [node.ownNarration?.speaker, ...node.textBlocks.flatMap(block => (block.paragraphs || []).map(p => p.own.speaker))]).filter(Boolean))];
    const usedVoices = [...new Set([...saved.characters.map(value => value.voice), ...nodes.filter(node => node.file && node.kind !== 'Function').flatMap(node => [node.ownNarration?.voice, ...node.textBlocks.flatMap(block => (block.paragraphs || []).map(p => p.own.voice))])].filter(Boolean))];
    return { root, savedVoices: saved.voices, characters: saved.characters,
        voices: [...new Set([...saved.voices, ...saved.characters.map(value => value.voice), ...options.voices].filter(Boolean))].sort(),
        usedCharacters, usedVoices, speakers: options.speakers, title: root.tags.find(tag => tag.key === 'title')?.value || root.title };
}
module.exports = { storySettings, editCatalog };
