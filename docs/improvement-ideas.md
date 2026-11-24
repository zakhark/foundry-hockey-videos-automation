# Improvement Ideas & Backlog

## 1. Performance & Rendering

- **Input-level seeking in FFmpeg video rendering (`src/process.mjs`)**
  - Currently, `renderEditedVideo` passes a single `-i plan.input` and uses `trim=start=...:end=...` inside `-filter_complex`, forcing FFmpeg to decode all warmup and intermission frames before discarding them.
  - **Improvement:** Pass `-ss <start> -to <end> -i <input>` per period segment (`[0:v]`, `[1:v]`, `[2:v]`) so FFmpeg jumps directly to keyframes via demuxer seek (30–50% faster rendering).

- **Parallelize frame extraction in AI Vision verification (`src/fallback.mjs`)**
  - `pickGoalsWithVision` and `verifyFaceoffCandidatesWithVision` spawn a separate `ffmpeg` process sequentially for each individual frame tile (`3` or `4` processes per candidate).
  - **Improvement:** Run tile extractions concurrently (e.g. concurrency limit of 4) to cut frame-extraction time by ~3–4x.

- **Single-pass audio decoding in `findGoalBeforeFaceoffAudio` (`src/fallback.mjs`)**
  - Currently spawns FFmpeg twice on the same `[winStart, winEnd]` window (once for broadband RMS, once for the `2.2–4.8 kHz` whistle bandpass filter).
  - **Improvement:** Decode the 16 kHz PCM window once and compute both broadband and bandpass RMS in JS.

- **Single-pass PNG reading during scoreboard OCR (`src/process.mjs`)**
  - Avoid re-reading crop PNGs from disk during the score OCR loop by extracting or caching `scoreBox` data when needed.

## 2. UX & Reliability

- **Add / Remove Goals in the Process Review UI (`src/review-ui.mjs`, `src/process.mjs`)**
  - In `process` mode, periods have `+ Add Period` and `×` remove buttons, and `upload` mode has `+ Add` and `×` for chapters, but the **Goals** list in `process` mode only allows editing existing goals (and hides the section if 0 goals were detected).
  - **Improvement:** Add `+ Add Goal` and `×` remove buttons in `process` mode and persist the updated array back to `plan.goals` in `reviewAndOverrideFallbackPlan`.

- **Network timeouts on Gemini / OpenRouter `fetch` calls (`src/fallback.mjs`)**
  - `callVisionModel` currently calls `fetch(...)` without a timeout signal.
  - **Improvement:** Add `signal: AbortSignal.timeout(90_000)` so a hung multi-image API request automatically fails over to the next model/provider in `.auth/ai.json`.

- **WinGet binary resolution in `src/download.mjs` (`src/download.mjs`, `src/ffmpeg.mjs`)**
  - `src/ffmpeg.mjs` has `resolveBinary('ffmpeg')` which searches WinGet packages when `ffmpeg` isn't on `PATH`, whereas `src/download.mjs` uses `where.exe` (`commandExists`).
  - **Improvement:** Extend `resolveBinary` in `src/ffmpeg.mjs` to also match `yt-dlp` in WinGet packages and reuse it in `src/download.mjs`.

- **Cross-platform font path resolution (`src/process.mjs`, `src/fallback.mjs`, `src/ffmpeg.mjs`)**
  - Centralize the hardcoded `'C\\:/Windows/Fonts/segoeui.ttf'` path into a helper in `src/ffmpeg.mjs` with a fallback font.

## 3. Code Cleanup & Maintainability

- **Shared timestamp utilities (`src/time.mjs`)**
  - Deduplicate `formatTimestamp` / `formatSec` / `fmtTime` and `parseTimestampInput` / `parseMmSs` currently repeated across `src/process.mjs`, `src/fallback.mjs`, `src/benchmark.mjs`, `src/review-ui.mjs`, `src/analytics.mjs`, and `src/analytics-ui.mjs`.

- **Forward remaining CLI flags in `src/run.mjs`**
  - Forward `--plan`, `--keep-temp`, `--force-fallback`, `--chapters`, and `--sniff-only` through `npm run game`.

- **Further AI fallback tuning for dense multi-goal bursts (`src/fallback.mjs`)**
  - In periods with 4+ goals in a ~3-minute span (such as `110385` Period 2), pre-filter candidate faceoffs by checking that the audio immediately preceding the candidate faceoff has a quiet stoppage (`[faceoffTime - 5s, faceoffTime]`) so mid-play neutral-zone frames are rejected before Vision verification.

## 4. Goal Analytics (Phase 2 Backlog)

- **Multi-game / season dashboard**
  - Aggregate `downloads/*.analytics.json` files into a season-level shot heatmap, shooting%, xG totals, and player leaderboard across games.

- **Auto-detect `<id>.annotations.json` in headless mode**
  - Automatically load an existing `<id>.annotations.json` when running `npm run analytics` without `--validate` (with a flag such as `--ignore-annotations` to opt out).

- **Non-goal event tracking**
  - Extend manual/AI tagging beyond goals to all shots on goal, saves, and offensive-zone faceoffs for fuller xG and goalie shot charts.
