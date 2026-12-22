import { spawn } from 'node:child_process';
import { mapEditedTimeToRaw } from './analytics.mjs';

// Compare each second to its local noise floor. Crowd reactions, whistles and
// impacts are candidates for human review, never evidence that a goal occurred.
export function pickAudioPeaks(levels, plan, edited = false, limit = 12) {
  const peaks = [];
  const segments = plan.segments || [];
  for (let i = 1; i < levels.length - 1; i++) {
    if (levels[i] < -55 || levels[i] < levels[i-1] || levels[i] <= levels[i+1]) continue;
    const window = levels.slice(Math.max(0, i - 15), i + 16).sort((a, b) => a - b);
    const rise = levels[i] - window[Math.floor(window.length / 2)];
    if (rise < 5) continue;
    const rawTime = edited ? mapEditedTimeToRaw(i + 0.5, segments, Number(plan.transitionSec ?? 1) || 0) : i + 0.5;
    const index = segments.findIndex(s => rawTime >= s.start && rawTime <= s.end);
    if (segments.length && index < 0) continue;
    if (index >= 0 && (rawTime < segments[index].start + 5 || rawTime > segments[index].end - 5)) continue;
    peaks.push({ rawTime, period: Math.max(1, index + 1), rise: Math.round(rise) });
  }
  const result = [];
  for (const peak of peaks.sort((a, b) => b.rise - a.rise)) {
    if ([...(plan.goals || []), ...result].some(m => Math.abs(m.rawTime - peak.rawTime) < 15)) continue;
    result.push(peak);
    if (result.length === limit) break;
  }
  return result.sort((a, b) => a.rawTime - b.rawTime);
}

export async function scanHighlightAudio(ffmpeg, input, plan, signal) {
  const child = spawn(ffmpeg, ['-v','error','-nostdin','-i',input,'-vn','-ac','1','-ar','8000','-f','s16le','pipe:1'],
    { windowsHide: true, signal, timeout: 180000, stdio: ['ignore', 'pipe', 'ignore'] });
  const levels = [];
  let pending = Buffer.alloc(0);
  child.stdout.on('data', chunk => {
    const samples = Buffer.concat([pending, chunk]);
    let offset = 0;
    for (; offset + 16000 <= samples.length; offset += 16000) {
      let power = 0;
      for (let k = offset; k < offset + 16000; k += 2) power += samples.readInt16LE(k) ** 2;
      levels.push(10 * Math.log10((1 + power / 8000) / 32768 ** 2));
    }
    pending = samples.subarray(offset);
  });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error('Cannot scan rink audio. Check the sound track and FFmpeg.')));
  });
  return pickAudioPeaks(levels, plan, /\.edited\.(?:mp4|mkv|mov)$/i.test(input));
}
