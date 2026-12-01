// Extract actual Ink output, including include-file scopes and character voices.
const { Story } = require('inkjs');
const { createHash } = require('crypto');
const { setImmediate: yieldTurn } = require('node:timers/promises');
const { readLine } = require('./narrationMetadata');
const hash = value => createHash('sha256').update(value).digest('hex');
async function collectLines(content, { signal, seed = 1, maxStates = 500, maxTurns = 100 } = {}) {
    if (!Number.isSafeInteger(seed) || seed < 0) throw Error('Narration seed must be a nonnegative integer.');
    const initial = new Story(content), queue = [], seen = new Set(), lines = new Map();
    initial.onError = message => { throw Error(message); };
    initial.ValidateExternalBindings(); initial.state.storySeed = seed; initial.state.previousRandom = 0;
    queue.push({ state: initial.state.ToJson(), turns: 0 });
    const deadline = performance.now() + 10000;
    while (queue.length) {
        signal?.throwIfAborted(); await yieldTurn();
        if (seen.size >= maxStates || performance.now() > deadline) throw Error('Narration exploration limit reached. Simplify loops or use a bounded story before recording.');
        const item = queue.shift(), signature = hash(item.state);
        if (seen.has(signature)) continue;
        if (item.turns > maxTurns) throw Error('Narration exploration reached 100 choices on one path.');
        seen.add(signature);
        const story = new Story(content); story.onError = message => { throw Error(message); }; story.state.LoadJson(item.state);
        let chunks = 0;
        while (story.canContinue) {
            do {
                signal?.throwIfAborted();
                if (performance.now() > deadline || chunks > 10000) throw Error('Narration exploration limit reached. Check for a loop.');
                story.ContinueAsync(8); if (!story.asyncContinueComplete) await yieldTurn();
            } while (!story.asyncContinueComplete);
            chunks++;
            const line = readLine(story);
            if (!line.text) continue;
            if (!/^[a-z][a-z0-9_-]{0,63}$/.test(line.id)) throw Error('Every spoken line needs a stable id tag. Set a story voice in Story settings or generate from the visual editor.');
            if (line.narration && line.narration !== 'dynamic') throw Error('Unknown narration mode for ' + line.id + '. Use narration: dynamic or remove the tag.');
            const previous = lines.get(line.id);
            if (previous && (previous.narration !== line.narration || (line.narration !== 'dynamic' && (previous.text !== line.text || previous.voice !== line.voice || previous.speaker !== line.speaker)))) {
                throw Error('Line ' + line.id + ' varies across paths. Mark it narration: dynamic or give different spoken lines distinct IDs.');
            }
            if (!line.voice && line.narration !== 'dynamic') throw Error('Choose a voice for ' + line.speaker + ' (' + line.id + ') in Story settings.');
            lines.set(line.id, { id: line.id, text: line.text, speaker: line.speaker, voice: line.voice, narration: line.narration });
        }
        for (const choice of story.currentChoices) {
            const next = new Story(content); next.state.LoadJson(story.state.ToJson()); next.ChooseChoiceIndex(choice.index);
            queue.push({ state: next.state.ToJson(), turns: item.turns + 1 });
        }
    }
    return [...lines.values()];
}
module.exports = { collectLines, hash };
