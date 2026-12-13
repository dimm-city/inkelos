/* Cinematic Ink reader. Narration follows the displayed frame, never prefetched output. */
(async () => {
  'use strict';
  const content = window.storyContent;
  if (!content || typeof content !== 'object') throw new Error('Missing compiled storyContent. Export for web in Inky or run the build command.');
  const assets = window.storyAssets || {};
  const seed = assets.seed ?? 1;
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error('The story seed must be a nonnegative integer.');
  async function contentId(content) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ content, seed })));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  const id = await contentId(content);
  const game = { ...assets, content, seed, id, media: assets.media || { 'cover.png': 'cover.png' }, audio: assets.audio || {} };
  const contract = window.DimmInkContract;
  const ui = Object.fromEntries(['appearance','appearance-status','title','subtitle','description','cover-description','author','footer-title','intro','reader','scene','scene-figure','scene-image','scene-description','scene-caption','speaker','speaker-caption','story-card','passages','choices','decision-panel','decision-context','ending-panel','ending-title','ending-description','status','begin','continue','rewind','save','load','restart','again','transcript-open','transcript-modal','transcript-close','transcript-lines','ending-transcript','sound-toggle','voice-controls','voice-status','voice-time','voice-progress','voice-play','narration'].map(id => [id, document.getElementById(id)]));
  const storageKey = () => `dimm-ink:${game.id}`;
  const audio = ui.narration;
  const recordings = game.audio || {};
  const hasNarration = Object.keys(recordings).length > 0;
  let story, lines = [], history = [], frame = 0, turn = null;
  let started = false, busy = false, failed = false, soundOn = true, audioTicket = 0;

  function status(message, error = false) {
    ui.status.textContent = message;
    ui.status.toggleAttribute('data-error', error);
  }
  function createStory(content = game.content) {
    const next = contract.createStory(inkjs.Story, content, game.seed ?? 1);
    // Bind real externals here if extending the host. Bundled stories have none.
    return next;
  }
  function hasSave() {
    try { return localStorage.getItem(storageKey()) !== null; }
    catch { return false; }
  }
  function updateControls() {
    ui.begin.disabled = busy;
    ui.continue.disabled = busy || failed;
    ui.restart.disabled = busy || !started;
    ui.save.disabled = busy || failed || !started;
    ui.rewind.disabled = busy || !history.length;
    ui.load.disabled = busy || !hasSave();
    ui.again.disabled = busy;
    for (const button of ui.choices.querySelectorAll('button')) button.disabled = busy || failed;
  }
  function snapshot() { return { state: story.state.ToJson(), lines: structuredClone(lines), frame, turn }; }
  function nextFrame(from) {
    for (let i = from; i < lines.length; i++) if (lines[i].text || contract.tags(lines[i].tags).image) return i;
    return lines.length;
  }
  function stopVoice() {
    audioTicket++;
    audio.pause();
    audio.removeAttribute('src');
    audio.removeAttribute('data-line-id');
    audio.load();
    ui['voice-progress'].value = 0;
    ui['voice-time'].textContent = '';
  }
  function voiceStatus(message, button) {
    ui['voice-status'].textContent = message;
    if (button) ui['voice-play'].textContent = button;
  }
  function playVoice() {
    if (!soundOn || !started || frame >= lines.length || !audio.getAttribute('src')) return;
    const ticket = audioTicket;
    const attempt = audio.play();
    if (attempt && attempt.catch) attempt.catch(error => {
      if (ticket !== audioTicket || error.name === 'AbortError') return;
      voiceStatus(error.name === 'NotAllowedError' ? 'Press Play narration to listen.' : 'Narration unavailable. You can keep reading.', 'Play narration');
    });
  }
  function configureVoice(line, autoplay) {
    if (line.narration === 'dynamic') { ui['voice-controls'].hidden = true; return; }
    const record = recordings[line.id];
    ui['voice-controls'].hidden = !record;
    if (!record) {
      if (game.narrationCoverage === 'complete' && line.text) throw new Error(`Missing narration for ${line.id || 'an untagged line'}.`);
      return;
    }
    if (!matchesRecording(line, record)) throw new Error(`Narration no longer matches ${line.id}. Rebuild from reviewed words and recordings.`);
    audio.src = record.src;
    audio.dataset.lineId = line.id;
    voiceStatus(soundOn ? 'Narration ready.' : 'Sound is off.', 'Play narration');
    if (autoplay && soundOn) playVoice();
  }
  function matchesRecording(line, record) {
    const voice = line.voice || game.narrationCast?.[line.speaker];
    return record.text === line.text && record.speaker === line.speaker && (!voice || record.voice === voice);
  }
  function paragraph(line) {
    const p = document.createElement('p');
    for (const token of (contract.tags(line.tags).class || '').split(/\s+/).filter(Boolean)) if (/^[a-zA-Z_][\w-]*$/.test(token)) p.classList.add(token);
    p.textContent = line.text;
    return p;
  }
  function imageSource(key) {
    if (Object.hasOwn(game.media, key)) return game.media[key];
    if (/[\\:#?{}\[\]\r\n]/.test(key) || key.split('/').some(part => !part || part === '.' || part === '..') || !/\.(png|jpe?g|webp|gif|avif)$/i.test(key)) throw new Error(`Invalid local image: ${key}.`);
    return key.split('/').map(encodeURIComponent).join('/');
  }
  function setScene(context) {
    ui.scene.textContent = context.scene;
    ui['scene-description'].textContent = context.scene_description;
    ui['scene-caption'].textContent = context.scene_description;
    ui['scene-figure'].hidden = !context.image;
    ui['scene-caption'].hidden = !!context.image || !context.scene_description;
    if (context.image) {
      ui['scene-image'].src = imageSource(context.image);
      ui['scene-image'].alt = context.alt;
    } else ui['scene-image'].removeAttribute('src');
  }
  function render(focus = false, autoplay = true) {
    stopVoice();
    document.body.dataset.phase = started ? 'play' : 'intro';
    ui.intro.hidden = started; ui.reader.hidden = !started;
    ui['transcript-open'].hidden = !started;
    ui['voice-controls'].hidden = true;
    ui.choices.replaceChildren();
    if (!started) { updateControls(); return; }
    const reading = frame < lines.length;
    const choosing = !reading && story.currentChoices.length > 0;
    ui['story-card'].hidden = !reading;
    ui['decision-panel'].hidden = !choosing;
    ui['ending-panel'].hidden = reading || choosing;
    const context = contract.context(lines, frame);
    setScene(context);
    ui['decision-context'].textContent = context.decision_context;
    ui['ending-title'].textContent = context.ending_title;
    ui['ending-description'].textContent = context.ending_description;
    if (reading) {
      const line = lines[frame], meta = contract.tags(line.tags);
      ui.speaker.textContent = line.speaker;
      ui['speaker-caption'].textContent = meta.speaker_caption || '';
      ui['speaker-caption'].hidden = !meta.speaker_caption;
      ui['story-card'].dataset.speaker = line.speaker;
      ui['story-card'].dataset.lineId = line.id;
      ui.passages.replaceChildren();
      if (line.text) ui.passages.append(paragraph(line));
      configureVoice(line, autoplay);
    } else if (choosing) {
      for (const choice of story.currentChoices) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'choice'; button.dataset.dcFocus = ''; button.textContent = choice.text;
        const meta = contract.tags(choice.tags || []);
        if (meta.choice_id) button.dataset.choiceId = meta.choice_id;
        button.addEventListener('click', () => choose(choice.index));
        ui.choices.append(button);
      }
    }
    updateControls();
    if (focus) (reading ? ui.continue : choosing ? ui.choices.querySelector('button') : ui['ending-title']).focus({ preventScroll: true });
  }
  function fail(error) {
    stopVoice(); busy = false; failed = true; updateControls();
    status(`Story error: ${error.message}`, true);
  }
  async function collect(runtime) {
    const output = [];
    const deadline = performance.now() + 5000;
    let count = 0;
    while (runtime.canContinue) {
      runtime.ContinueAsync(16);
      while (!runtime.asyncContinueComplete) {
        if (performance.now() > deadline) throw new Error('Story did not reach a choice within five seconds. Check for a loop.');
        await new Promise(resolve => setTimeout(resolve, 0));
        runtime.ContinueAsync(16);
      }
      output.push(contract.readLine(runtime));
      if (++count > 2000 || performance.now() > deadline) throw new Error('Too much output before a choice. Check story flow.');
    }
    return output;
  }
  async function advance() {
    stopVoice(); busy = true; updateControls();
    const first = lines.length;
    try {
      turn = window.inkyPreview ? { state: story.state.ToJson(), first } : null;
      for (const line of await collect(story)) lines.push(line);
      frame = nextFrame(first); busy = false; render(true); status('');
    } catch (error) { fail(error); }
  }
  function start() {
    if (busy) return;
    try { story = createStory(); lines = []; history = []; frame = 0; started = true; failed = false; void advance(); }
    catch (error) { fail(error); }
  }
  function choose(index) {
    if (busy || failed) return;
    try {
      history.push(snapshot()); if (history.length > 50) history.shift();
      story.ChooseChoiceIndex(index); void advance();
    } catch (error) { fail(error); }
  }
  function validateSnapshot(saved) {
    if (!saved || typeof saved.state !== 'string' || !Array.isArray(saved.lines)) throw new Error('Saved transcript is invalid.');
    const clean = saved.lines.map(line => {
      if (!line || typeof line.text !== 'string' || !Array.isArray(line.tags)) throw new Error('Saved transcript is invalid.');
      return contract.line(line.text, line.tags);
    });
    const position = saved.frame === undefined ? clean.length : saved.frame;
    if (!Number.isInteger(position) || position < 0 || position > clean.length) throw new Error('Saved reading position is invalid.');
    const turn = saved.turn || null;
    if (turn && (typeof turn.state !== 'string' || !Number.isInteger(turn.first) || turn.first < 0 || turn.first > clean.length)) throw new Error('Saved turn is invalid.');
    return { state: saved.state, lines: clean, frame: position, turn };
  }
  function restore(saved) {
    const clean = validateSnapshot(saved), next = createStory();
    next.state.LoadJson(clean.state);
    story = next; lines = clean.lines; frame = clean.frame; turn = clean.turn; started = true; failed = false;
    render(true, false); // Restored lines are ready to replay, not played unexpectedly.
  }
  function rewind() {
    if (busy || !history.length) return;
    try { restore(history[history.length - 1]); history.pop(); updateControls(); status('Returned to the previous choice.'); }
    catch (error) { fail(error); }
  }
  function showTranscript() {
    audio.pause(); ui['transcript-lines'].replaceChildren();
    for (const line of lines.slice(0, Math.min(frame + 1, lines.length))) {
      const meta = contract.tags(line.tags);
      if (!line.text && !meta.image) continue;
      const item = document.createElement('div'); item.className = 'transcript-line';
      if (meta.image) {
        const figure = document.createElement('figure'), img = document.createElement('img');
        img.className = 'story-image'; img.src = imageSource(meta.image); img.alt = meta.alt || '';
        figure.append(img);
        const caption = contract.context(lines, lines.indexOf(line)).scene_description;
        if (caption) { const text = document.createElement('figcaption'); text.textContent = caption; figure.append(text); }
        item.append(figure);
      }
      if (line.text) { const label = document.createElement('strong'); label.textContent = line.speaker; item.append(label, paragraph(line)); }
      ui['transcript-lines'].append(item);
    }
    ui['transcript-modal'].showModal();
  }
  ui.appearance.value = document.documentElement.dataset.appearance || 'system';
  ui.appearance.addEventListener('change', () => {
    const mode = ui.appearance.value;
    window.dimmAppearance(mode);
    try { localStorage.setItem('dimm-ink:appearance', mode); ui['appearance-status'].hidden = true; }
    catch {
      ui['appearance-status'].textContent = 'Appearance changed for this visit. This browser could not remember it.';
      ui['appearance-status'].hidden = false;
    }
  });
  ui.begin.addEventListener('click', start);
  ui.continue.addEventListener('click', () => {
    if (busy || failed) return;
    try { frame = nextFrame(frame + 1); render(true); status(''); }
    catch (error) { fail(error); }
  });
  ui.rewind.addEventListener('click', rewind);
  ui.again.addEventListener('click', () => history.length ? rewind() : start());
  ui.restart.addEventListener('click', () => {
    if (busy) return;
    if (ui['transcript-modal'].open) ui['transcript-modal'].close();
    lines = []; history = []; frame = 0; started = false; failed = false;
    render(); status(''); ui.begin.focus();
  });
  ui.save.addEventListener('click', () => {
    if (busy || failed || !started) return;
    try { localStorage.setItem(storageKey(), JSON.stringify({ id: game.id, ...snapshot(), history })); updateControls(); status('Saved in this browser.'); }
    catch { status('Saving is unavailable in this browser or its storage is full.', true); }
  });
  ui.load.addEventListener('click', () => {
    if (busy) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()));
      if (!saved || saved.id !== game.id || !Array.isArray(saved.history) || saved.history.length > 50) throw new Error('Saved story is incompatible.');
      const previous = saved.history.map(validateSnapshot);
      restore(saved); history = previous; updateControls(); status('Saved story loaded.');
    } catch (error) { status(`Could not load: ${error.message}`, true); }
  });
  ui['sound-toggle'].hidden = !hasNarration;
  ui['sound-toggle'].addEventListener('click', () => {
    soundOn = !soundOn;
    ui['sound-toggle'].textContent = soundOn ? 'Sound on' : 'Sound off';
    ui['sound-toggle'].setAttribute('aria-pressed', String(soundOn));
    if (!soundOn) { audio.pause(); voiceStatus('Sound is off.', 'Play narration'); }
    else playVoice();
  });
  ui['voice-play'].addEventListener('click', () => {
    if (!soundOn) { ui['sound-toggle'].click(); return; }
    if (!audio.paused) audio.pause();
    else { if (audio.ended) audio.currentTime = 0; playVoice(); }
  });
  audio.addEventListener('playing', () => voiceStatus('Playing narration.', 'Pause narration'));
  audio.addEventListener('pause', () => {
    if (!audio.getAttribute('src')) return;
    voiceStatus(soundOn ? (audio.ended ? 'Narration complete.' : 'Narration paused.') : 'Sound is off.', audio.ended ? 'Replay narration' : 'Play narration');
  });
  audio.addEventListener('ended', () => voiceStatus('Narration complete.', 'Replay narration'));
  audio.addEventListener('error', () => { if (audio.getAttribute('src')) voiceStatus('Narration unavailable. You can keep reading.', 'Play narration'); });
  audio.addEventListener('timeupdate', () => {
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    ui['voice-progress'].value = Math.min(1, audio.currentTime / audio.duration);
    ui['voice-time'].textContent = `${Math.floor(audio.currentTime)}s / ${Math.ceil(audio.duration)}s`;
  });
  ui['transcript-open'].addEventListener('click', showTranscript);
  ui['ending-transcript'].addEventListener('click', showTranscript);
  ui['transcript-close'].addEventListener('click', () => ui['transcript-modal'].close());
  function updateMetadata() {
    const meta = contract.tags(story.globalTags || []);
    ui.title.textContent = meta.display_title || meta.title || 'Dimm City story';
    ui['footer-title'].textContent = ui.title.textContent;
    document.title = meta.title || ui.title.textContent;
    ui.author.textContent = meta.author || '';
    ui.subtitle.textContent = meta.subtitle || ui.subtitle.textContent;
    ui.description.textContent = meta.description || ui.description.textContent;
    ui['cover-description'].textContent = meta.cover_description || '';
    ui['cover-description'].hidden = !meta.cover_description;
    document.querySelector('.world-art').style.backgroundImage = meta.background ? `url(${JSON.stringify(imageSource(meta.background))})` : '';
  }
  // Only Inky's temporary browser preview supplies this bridge.
  if (window.inkyPreview) window.inkyPreview.accept(async content => {
    if (busy || failed) throw new Error('Wait for the story to finish advancing, then save again.');
    const previous = story, position = frame, checkpoint = turn;
    const next = createStory(content);
    let updated = lines, nextFrame = frame;
    if (started) {
      if (!checkpoint) throw new Error('Restart preview to update a save from an older player.');
      // Re-run only this turn: post-turn saves contain the old prose and choices.
      next.state.LoadJson(checkpoint.state);
      updated = lines.slice(0, checkpoint.first).concat(await collect(next));
      if (frame >= lines.length) nextFrame = updated.length;
      else if (frame >= checkpoint.first) {
        const current = lines[frame];
        nextFrame = current.id ? updated.findIndex((line, i) => i >= checkpoint.first && line.id === current.id) : frame;
        if (nextFrame < checkpoint.first || nextFrame >= updated.length) throw new Error('The displayed line was removed. Restart preview.');
      }
      // A later rewind must also be loadable by the new runtime.
      for (const saved of history) {
        const check = createStory(content);
        check.state.LoadJson(saved.state);
        if (saved.turn) check.state.LoadJson(saved.turn.state);
      }
      for (const line of updated) {
        const image = contract.tags(line.tags).image;
        if (image) imageSource(image);
        if (line.narration === 'dynamic') continue;
        const record = recordings[line.id];
        if (record && !matchesRecording(line, record)) throw new Error(`Narration no longer matches ${line.id}. Rebuild the recordings.`);
        if (!record && game.narrationCoverage === 'complete' && line.text) throw new Error(`Missing narration for ${line.id || 'an untagged line'}.`);
      }
    }
    const id = await contentId(content);
    if (busy || failed || story !== previous || frame !== position || turn !== checkpoint) throw new Error('The game advanced during the update. Save again to retry.');
    game.content = content; game.id = id;
    story = next; lines = updated; frame = nextFrame;
    updateMetadata();
    render(false, false); // Keep reading position; never replay audio on a source save.
    if (ui['transcript-modal'].open) showTranscript();
    status('Preview updated.');
  });
  try {
    story = createStory();
    updateMetadata();
    render();
  } catch (error) { fail(error); }
})().catch(error => {
  const status = document.getElementById('status');
  status.textContent = `Story error: ${error.message}`;
  status.setAttribute('data-error', '');
});
