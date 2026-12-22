import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveDrawtextFontOption } from './ffmpeg.mjs';

export const personalities = {
  broadcast: ['Professional', 'Crisp, precise live sports commentary with measured analysis.', 'Fenrir', 'Charon'],
  hometown: ['Hometown', 'Root for the home broadcast’s team with warmth and rising excitement. Credit good plays on both sides.', 'Puck', 'Gacrux'],
  beer: ['Beer League', 'Two teammates in the stands. Conversational, dry humor, affectionate inside jokes from the notes. Let the play breathe.', 'Sadachbia', 'Algenib'],
  roast: ['Friendly roast', 'Playful, good-natured chirps about the play, never appearance, identity or invented personal details.', 'Orus', 'Kore'],
  documentary: ['Documentary', 'Reflective storytelling, cinematic pauses, understated goal calls and thoughtful analysis.', 'Iapetus', 'Schedar'],
  hype: ['Hype', 'Explosive, short, rhythmic calls. Very few words. Make room for the crowd.', 'Zephyr', 'Sadaltager'],
};

export const digest = obj => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 32);

export function writeFileAtomically(file, data) {
  const temporary = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, data);
    fs.renameSync(temporary, file);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch { /* Keep the original error. */ }
  }
}

export function normalizeReplayFraming(moment) {
  const number = (value, fallback, low, high) => {
    const n = value == null || value === '' ? NaN : Number(value);
    return Number.isFinite(n) ? Math.max(low, Math.min(high, n)) : fallback;
  };
  return {
    ...moment,
    zoom: number(moment.zoom, 1, 1, 2.5),
    focusX: number(moment.focusX, 0.5, 0, 1),
    focusY: number(moment.focusY, 0.5, 0, 1),
  };
}

export function mediaSignature(file) {
  if (!file) return null;
  const stat = fs.statSync(file);
  return [file, stat.size, stat.mtimeMs];
}

// Trim only old renderer-owned clips. Leave the active reel, recent previews
// and paid voice assets intact, even if the current edit exceeds the budget.
export function pruneClipCache(dir, active, budget = 2 * 1024 ** 3) {
  const retained = new Set(active);
  let bytes = 0;
  const candidates = [];
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{32}\.mp4$/.test(name)) continue;
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    bytes += stat.size;
    if (!retained.has(file) && Date.now() - stat.mtimeMs > 86400000) {
      candidates.push({ file, size: stat.size, time: stat.mtimeMs });
    }
  }
  for (const entry of candidates.sort((a, b) => a.time - b.time)) {
    if (bytes <= budget) break;
    try {
      fs.unlinkSync(entry.file);
      bytes -= entry.size;
    } catch { /* Another render may still be reading it. */ }
  }
}

export function scriptSignature(item, project) {
  const m = item.moment;
  const s = project.settings || {};
  return digest([project.introContext, project.ourTeam, s.commentaryMode, s.personality || 'broadcast',
    item.title, item.subtitle, item.scoreBefore, item.scoreAfter, m?.rawTime, m?.note,
    m?.playerGoalNumber, m?.replay, m?.team, m?.player, m?.type]);
}

// Estimate the goal word within a single cached take. Ignore silence between
// turns, so a long pause before the analyst doesn't delay the play caller.
export function goalCallTiming(lines, duration, wav) {
  const words = (lines || []).flatMap(line => String(line?.text || '').toLowerCase().match(/[a-z0-9'-]+/g) || []);
  let i = words.findIndex(w => /^(scores|scored|buries|buried|nets|finishes|converts|tallies)$/.test(w));
  if (i < 0) i = words.findIndex(w => /^(goal|score|home)$/.test(w));
  if (i < 0 || !duration) return { lead: Math.min(3.75, duration * 0.45) };
  let analystStart;
  const weight = w => 0.55 + Math.min(w.length, 10) / 10;
  const sum = list => list.reduce((n, w) => n + weight(w), 0);
  const fraction = sum(words.slice(0, i)) / sum(words);
  let lead = duration * fraction;
  if (wav?.length > 44 && wav.readUInt16LE(20) === 1 && wav.readUInt16LE(34) === 16) {
    const step = 2 * Math.max(1, Math.round(wav.readUInt32LE(28) / 100));
    let chunk = 12;
    while (chunk + 8 <= wav.length && wav.toString('ascii', chunk, chunk + 4) !== 'data') {
      const size = wav.readUInt32LE(chunk + 4);
      chunk += 8 + size + (size % 2);
    }
    const frames = [];
    if (chunk + 8 <= wav.length) {
      const start = chunk + 8;
      const end = Math.min(wav.length, start + wav.readUInt32LE(chunk + 4));
      for (let j = start; j + step <= end; j += step) {
        let energy = 0;
        for (let k = j; k < j + step; k += 2) energy += wav.readInt16LE(k) ** 2;
        if (energy / (step / 2) > 180 ** 2) frames.push((j - start) / step / 50);
      }
    }
    if (frames.length) {
      lead = frames[Math.floor(fraction * frames.length)];
      if (lines[1]?.speaker === 'Color' && lines[0]?.speaker !== 'Color') {
        const text = lines.map(l => String(l?.text || ''));
        const expected = duration * text[0].length / text.join('').length;
        let best = 0;
        for (let n = 1; n < frames.length; n++) {
          const gap = frames[n] - frames[n - 1];
          const distance = Math.abs(frames[n] - expected);
          if (gap < 0.32 || distance > 2 || frames[n] < lead + 0.5) continue;
          if (gap / (1 + distance) > best) {
            best = gap / (1 + distance);
            analystStart = frames[n];
          }
        }
      }
    }
  }
  // Let the call crest slightly after the puck crosses the line.
  return { lead: Math.min(6, Math.max(0, Math.round((lead - 0.25) * 100) / 100)), analystStart };
}

export function autoSyncEnabled(m) {
  return m.autoSync ?? (m.commOffsetSec == null || Number(m.commOffsetSec) === -1.5);
}

export function broadcastFilters(item, width, height, duration, vertical) {
  const m = item.moment;
  const goal = m?.type === 'goal';
  const scale = width / 1280;
  const px = n => Math.round(scale * n);
  const y = vertical ? Math.floor(height * 0.71) : height - px(146);
  const at = goal ? Math.min(duration - 1, item.momentOffset + 0.2) : 0.25;
  const enable = ":enable='between(t," + at + ',' + Math.min(duration, at + 5) + ")'";
  const box = (x, w, color) => 'drawbox=x=' + px(x) + ':y=' + y + ':w=' + px(w) + ':h=' + px(108) + ':color=' + color + ':t=fill' + enable;
  const label = (str, dy, size, color) => {
    // Keep user input out of the filter grammar. Expansion is explicitly off.
    const text = String(str ?? '').replace(/'/g, '’').replace(/[^\p{L}\p{N} .:’#·\-–()]/gu, ' ').replace(/\s+/g, ' ').trim();
    const font = Math.min(size, Math.floor(1020 / Math.max(1, text.length * 0.63)));
    return 'drawtext=' + resolveDrawtextFontOption() + "expansion=none:text='" + text.slice(0, 78).replace(/:/g, '\\:') +
      "':fontcolor=" + color + ':fontsize=' + px(Math.max(18, font)) + ':x=' + px(74) + ':y=' + (y + px(dy)) + enable;
  };
  const top = (item.title ?? '') + (goal && String(m.player || '').trim() && m.playerGoalNumber === 3 ? '  ·  HAT TRICK' : '');
  const bottom = m && !goal ? 'P' + item.period + '  ·  ' + item.awayTeam + ' ' + item.scoreAfter.away + ' - ' +
    item.scoreAfter.home + ' ' + item.homeTeam : item.subtitle;
  return [box(46, 1188, '0x07172E@0.91'), box(46, 7, '0x35E3BC'),
    label(top, 14, 34, 'white'), label(bottom, 62, 25, '0x8DF5DD')];
}
