// Embedded in the self-contained review page. Keep browser dependencies inside this function.
export function createCutEditor(state, video, render, seek, format) {
  const el = id => document.getElementById(id);
  const snapshot = () => JSON.stringify({ segments: state.segments, goals: state.goals });
  const original = snapshot();
  const review = state.review;
  const draft = review?.draft;
  if (review?.staleDraft) el('draftWarning').textContent = 'The recording or edit plan changed. Studio skipped the old draft. Saving new edits will replace it.';
  let revision = draft?.revision ?? null;
  if (draft) Object.assign(state, { segments: draft.segments, goals: draft.goals });
  delete state.review;
  let current = snapshot();
  let saved = current;
  const past = [], future = [];
  let typing = null;
  let saving = null;
  const status = el('draftStatus');
  status.textContent = draft ? 'Draft restored' : review ? 'No pending edits' : '';

  // Serialize writes and coalesce typing while a write is pending. A stale tab cannot replace a newer draft.
  async function write() {
    while (current !== saved) {
      const value = current;
      const response = await fetch(state.postUrl, {
        method: 'POST',
        keepalive: value.length < 14000,
        headers: { 'Content-Type': 'application/json', [state.tokenHeader]: state.token },
        body: JSON.stringify({ action: 'draft', base: review.base, revision,
          discard: value === original, ...JSON.parse(value) }),
      });
      if (!response.ok) throw new Error(response.status === 409
        ? 'Game changed in another window. Reload to see the latest edits.' : 'Could not save draft.');
      revision = (await response.json()).revision;
      saved = value;
    }
  }
  function persist() {
    if (!review || saving) return saving;
    el('draftWarning').textContent = '';
    status.textContent = 'Saving…';
    saving = write().then(() => {
      status.textContent = revision ? 'Draft saved' : 'No pending edits';
      return true;
    }).catch(err => {
      status.textContent = 'Unsaved edits';
      el('draftWarning').textContent = err.message + ' Keep this tab open until saved.';
      return false;
    }).finally(() => { saving = null; });
    return saving;
  }
  async function flush() {
    if (!review) return true;
    if (saving && !await saving) return false;
    if (current !== saved && !await persist()) return false;
    state.base = review.base;
    state.revision = revision;
    return true;
  }
  if (review) window.addEventListener('beforeunload', e => {
    if (current !== saved) { e.preventDefault(); e.returnValue = ''; }
  });
  function controls() {
    el('undoEdit').disabled = !past.length;
    el('redoEdit').disabled = !future.length;
    el('discardEdit').hidden = current === original;
    const pending = state.goals.filter(g => g.reviewed === false).length;
    const unknown = state.goals.some(g => g.reviewed == null);
    el('goalCount').textContent = pending ? pending + ' to review' : unknown ? 'Review status unknown' : state.goals.length ? 'All reviewed' : '';
  }
  function changed(input) {
    const value = snapshot();
    if (value !== current) {
      if (!input || typing !== input) past.push(current);
      if (past.length > 100) past.shift();
      typing = input;
      el('previewLabel').textContent = 'Choose a goal to preview';
      future.length = 0;
      current = value;
      el('draftWarning').textContent = '';
      persist();
    }
    controls();
  }
  function restore(from, to) {
    if (!from.length) return;
    to.push(current);
    current = from.pop();
    typing = null;
    Object.assign(state, JSON.parse(current));
    render();
    el('draftWarning').textContent = '';
    persist();
  }
  el('undoEdit').onclick = () => restore(past, future);
  el('redoEdit').onclick = () => restore(future, past);
  el('discardEdit').onclick = () => {
    if (!confirm('Discard the draft and restore the saved periods and goals?')) return;
    Object.assign(state, JSON.parse(original));
    render();
  };
  document.addEventListener('focusout', () => { typing = null; });
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.matches('input, textarea, select')) return;
    if (e.code !== 'KeyZ' && e.code !== 'KeyY') return;
    e.preventDefault();
    el(e.shiftKey || e.code === 'KeyY' ? 'redoEdit' : 'undoEdit').click();
  });
  // Stack nearby times in separate lanes instead of moving markers away from their timestamps.
  const timeline = el('timeline');
  function layoutMarkers() {
    const width = timeline.clientWidth;
    if (!width) return;
    const lanes = [];
    const markers = [...timeline.querySelectorAll('.tl-goal')];
    markers.sort((a, b) => Number(a.dataset.position) - Number(b.dataset.position));
    for (const marker of markers) {
      const x = Math.min(width - 12, Math.max(12, width * Number(marker.dataset.position)));
      let lane = lanes.findIndex(last => Math.abs(x - last) >= 24);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = x;
      marker.style.left = x + 'px';
      marker.style.top = (3 + lane * 24) + 'px';
    }
    timeline.style.setProperty('--markers', Math.max(1, lanes.length) * 24 + 4 + 'px');
  }
  new ResizeObserver(layoutMarkers).observe(timeline);
  function preview(index) {
    const goal = state.goals[index];
    seek(Math.max(0, goal.rawTime - 5));
    video.play().catch(() => {});
    document.querySelectorAll('.goal-item').forEach((item, i) => item.classList.toggle('watching', i === index));
    el('previewLabel').textContent = 'Goal ' + (index + 1) + ' · ' + format(goal.rawTime);
  }
  function toggle(index) {
    const goal = state.goals[index];
    goal.reviewed = !goal.reviewed;
    render();
    document.getElementById('check_' + index)?.focus({ preventScroll: true });
  }

  // Sample a bounded number of frames in a separate decoder so seeking never moves the player.
  function filmstrip() {
    if (!Number.isFinite(video.duration) || video.duration <= 0) return;
    const strip = el('filmstrip');
    const probe = document.createElement('video');
    probe.muted = true;
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 90;
    const ctx = canvas.getContext('2d');
    let frame = 0;
    const timer = setTimeout(stop, 25000);
    function stop() {
      clearTimeout(timer);
      probe.onloadedmetadata = probe.onseeked = probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
    }
    probe.onerror = stop;
    probe.onloadedmetadata = () => { probe.currentTime = video.duration / 20; };
    probe.onseeked = () => {
      ctx.drawImage(probe, frame * 160, 0, 160, 90);
      if (++frame < 10) probe.currentTime = video.duration * (frame + 0.5) / 10;
      else {
        strip.appendChild(canvas);
        stop();
      }
    };
    probe.src = video.currentSrc || video.src;
    strip.onclick = event => {
      const rect = strip.getBoundingClientRect();
      seek(video.duration * (event.clientX - rect.left) / rect.width);
    };
  }
  if (video.readyState >= 1) filmstrip();
  else video.addEventListener('loadedmetadata', filmstrip, { once: true });
  return { changed, flush, preview, toggle, layoutMarkers };
}
