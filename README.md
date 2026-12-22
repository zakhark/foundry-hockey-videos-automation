# Foundry Hockey Studio (Video Pipeline)

Automates your post-game hockey workflow from `blackbearsports.tv` to YouTube:
1. **Download** the game stream (skipping pre-roll ads automatically)
2. **Edit & mark goals** (cuts warmups, intermissions, and trailing next-game footage; adds cross-dissolves, intro title, handshake-line end trim, and YouTube goal timestamps)
3. **Upload to YouTube** (sets title, goal chapters, and `unlisted` privacy — works right in your browser with zero Google Cloud setup)
4. **Analyze goals & shot heatmap (optional)** (extracts TimeToScore boxscore + rosters, lets you plot shot pins on the rink board locally, and exports `analytics-v1` JSON + HTML heatmap reports)

> **Visual Walkthrough:** Open the [interactive workflow guide preview](https://htmlpreview.github.io/?https://github.com/zakhark/foundry-hockey-videos-automation/blob/main/docs/workflow-guide.html) online, or click **Guide** inside Studio.

---

## Quick Start — Windows App (Recommended)

**No Git, no terminal, and no manual installs required.** **Node.js 26 LTS**, **FFmpeg (with `drawtext`)**, **`ffprobe`**, and **`yt-dlp`** are bundled, and it uses Microsoft Edge or Chrome already installed on Windows.

1. **Download the installer:** Grab **`FoundryHockeyStudio-Setup-*.exe`** from the [Latest Release](https://github.com/zakhark/foundry-hockey-videos-automation/releases/latest).
2. **Run it:** Double-click the `.exe` and follow the installer.
   > *If Windows SmartScreen says "Windows protected your PC", click **More info → Run anyway** (the installer is open-source and not code-signed yet).*
3. **Open Studio** from the desktop or Start menu. Choose your team, sign in to BlackBear TV and pick a folder for videos. You can revisit these choices in **Settings**.
4. **Choose a game**. Select the game name to open the Download step, or use **Download & prepare** to start immediately. Studio finds periods and goals after downloading. You can close the tab while this runs. Windows can notify you when the edits are ready for review.
5. **Review cuts and goals**, save your changes and choose **Create final video**. The **Share** screen lets you preview the result and upload to YouTube. Sharing, goal analytics and data export are optional.

### Automatic Updates, Videos Folder & Tray Behavior
- **1-click checksum-verified updates:** Studio checks GitHub Releases, verifies `SHA256SUMS.txt` before auto-installing, pauses conflicting actions while updating, exits cleanly, upgrades in place, and reopens automatically (falling back to a manual download link if checksum verification is unavailable).
- **System tray & automatic idle shutdown:** Right-click the puck tray icon anytime for **Open Studio**, **Open Videos Folder**, or **Quit Studio**. When all Studio browser tabs are closed and no task or update is running, the Windows Desktop App automatically shuts down after **10 minutes** of inactivity.
- **Configurable Videos Folder (`VIDEOS_DIR`):** All downloads, edits, and exports default to `%LOCALAPPDATA%\FoundryHockeyStudio\data\downloads` (separate from app files so upgrades and uninstalls preserve your data). Change it anytime in **Settings → General preferences → Videos folder** (**Browse…**, **Reset**, **Save changes**) and open it via **Open Videos Folder** in Settings or the system tray.

---

## macOS & Manual / Developer Setup

<details>
<summary>Run from source (macOS, Linux, or Windows CLI)</summary>

### 1. Install dependencies
Requires **Node.js 22+**, **`yt-dlp`**, and **`FFmpeg`** (with `drawtext`).

**Windows (`winget`):**
```powershell
winget install OpenJS.NodeJS.LTS
winget install yt-dlp.yt-dlp
winget install Gyan.FFmpeg
```
*(Or download the Node.js LTS Windows installer from [nodejs.org](https://nodejs.org/). Restart your terminal after installing so `node`, `npm`, `yt-dlp`, and `ffmpeg` are on `PATH`.)*

**macOS (`Homebrew`):**
```bash
brew install node yt-dlp ffmpeg-full
```
*(If Homebrew is not installed yet, install it from [brew.sh](https://brew.sh/) first, or download the Node.js LTS macOS installer from [nodejs.org](https://nodejs.org/). Install **`ffmpeg-full`**, not the standard `ffmpeg` formula: Homebrew's default `ffmpeg` is built without `libfreetype` and lacks the `drawtext` filter required for intro titles, AI fallback contact sheets, and analytics frame labels. Because `ffmpeg-full` is keg-only, this tool automatically checks `/opt/homebrew/opt/ffmpeg-full/bin` and `/usr/local/opt/ffmpeg-full/bin` and prefers a build with `drawtext`. To also put it on your shell `PATH`, add `export PATH="$(brew --prefix ffmpeg-full)/bin:$PATH"` to `~/.zshrc`, or override explicitly via `FFMPEG_PATH` / `FFPROBE_PATH`.)*

After opening a fresh terminal in this project folder, verify Node `v22+` and install Node packages (plus Playwright Chromium if Chrome/Edge isn't installed):
```bash
node -v
npm install
npx playwright install chromium
```

### 2. Guided setup & Studio launch
```bash
npm run setup
npm run setup -- --check
npm test
npm start
```
*(Or copy [.env.example](.env.example) to `.env` manually to set `TEAM_NAME` and optional env overrides. For BlackBear login via CLI: `npm run login`.)*

</details>

<details>
<summary>Optional: Direct YouTube Data API Uploader (Google Cloud OAuth)</summary>

> **No Google Cloud setup required if uploading manually:** You can skip this step completely and use the built-in **Upload in browser** flow in Studio (`npm start`) or CLI (`npm run upload -- <video> --manual`), which lets you open `youtube.com/upload`, copy the prepared title & description, and save the resulting YouTube URL into `<id>.meta.json`.

If you prefer automatic one-click API uploads via `npm run upload`:
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create/select a project.
2. Enable **YouTube Data API v3** (**APIs & Services → Library**).
3. Configure **Google Auth Platform** (click **Get started** if prompted):
   - **App Information:** any App name (e.g. `Hockey Uploader`) + your email
   - **Audience:** **External**
   - **Contact Information:** your email → **Create**
4. Under **Google Auth Platform → Audience → Test users**, click **+ Add users** and add the Google/YouTube email you upload with.
5. Under **Google Auth Platform → Clients → + Create client**:
   - Application type: **Desktop app**
   - Click **Create → Download JSON** and save the file as `.auth/youtube-client.json` (or install it from Studio's Settings tab).
6. Authorize your YouTube account once (`npm run yt-auth` or via Studio's Settings tab).

</details>

<details>
<summary>Optional: AI Vision Providers (.auth/ai.json)</summary>

Both scoreboard-less fallback (`src/fallback.mjs`, using local arena-horn, referee-whistle, and boxscore audio matching) and goal analytics (`--validate` manual mode in `src/analytics.mjs`) work **100% locally without AI API keys**. Configuring `.auth/ai.json` (or entering keys in Studio's Settings tab) is optional and adds multimodal AI assistance when available.

Create `.auth/ai.json` with one or more providers ordered by `priority` (lowest number runs first; if all models on a higher-priority provider fail or hit quota, it automatically falls through to the next provider):

```json
{
  "providers": [
    {
      "provider": "google_ai_studio",
      "apiKey": "YOUR_GOOGLE_AI_STUDIO_KEY",
      "priority": 1,
      "models": [
        "gemini-3.8-flash",
        "gemini-3.7-flash",
        "gemini-4-hydrogen",
        "gemini-2.5-pro",
        "gemini-flash-latest"
      ],
      "retryModels": [
        "gemini-2.5-pro",
        "gemini-4-hydrogen"
      ]
    },
    {
      "provider": "openrouter",
      "apiKey": "YOUR_OPENROUTER_KEY",
      "priority": 2,
      "models": [
        "google/gemini-2.5-flash",
        "google/gemma-4-31b-it:free",
        "google/gemma-4-26b-a4b-it:free"
      ]
    }
  ]
}
```

- **Supported `provider` values:** `"google_ai_studio"` (aliases: `"gemini"`, `"google"`), `"openrouter"`, and (in `src/analytics.mjs`) `"z.ai"` (alias: `"zai"`).
- **Setup guides:**
  - [Google AI Studio setup (create project & API key)](docs/google-ai-studio.md)
  - [OpenRouter setup (create account & API key)](docs/openrouter.md)
- **Recommended `google_ai_studio` order:** `gemini-3.8-flash` (fastest and most consistent on contact sheets) → `gemini-3.7-flash` → `gemini-4-hydrogen` → `gemini-3.1-pro-preview` (recommended over `gemini-2.5-pro` for goal analytics) → `gemini-2.5-pro` → `gemini-flash-latest`. Use `retryModels` (`gemini-2.5-pro` → `gemini-4-hydrogen`) for coarse-period count retries in `src/fallback.mjs`.
- **Recommended `openrouter` order:** `google/gemini-2.5-flash` (paid, low cost) → `google/gemma-4-31b-it:free` → `google/gemma-4-26b-a4b-it:free`. For spatial shot/assist goal analytics (`src/analytics.mjs`), `openai/gpt-6.2-sol`, `qwen/qwen4-max`, and `google/gemini-4-neon` are also available as presets.
- **Optional fields & env fallbacks:** Set `"enabled": false` to temporarily disable a provider without deleting it. Top-level array syntax `[{ "provider": ... }]` is also supported. `GEMINI_MODEL` / `OPENROUTER_MODEL` / `ZAI_MODEL` in `.env` override the model list when set, and `src/analytics.mjs` also reads `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, and `ZAI_API_KEY` from `.env` as fallbacks.

</details>

---

## Highlight reels

Open **Highlights** on an analyzed game. Studio uses the raw game when available and translates the timestamps if only the edited video remains.

1. Select **Local Only** for offline rink audio, horns and replays, or **AI Commentary** for a solo or two-person booth. Hiding a goal keeps the actual score and player milestones intact.
2. Use **Find more moments** to scan rink audio locally. Preview each sound spike, choose a type and add or dismiss it. Loud sounds can be whistles or bench noise. You can also pause the source and add a moment manually.
3. Turn on **Broadcast graphics** for optional scorer and score overlays. Open **Replay framing** and **Pick focus on frame** to select a player or the net. Set zoom to 1× to return to the full frame. This uses a fixed target, with no video sent for tracking.
4. In AI mode choose a personality in **AI Booth & Voices**. Audition the voices, adjust them individually and generate the script. With Gemini clip analysis enabled, generation may send muted six-second video samples to Google. Turn it off for a text-only brief. Set **Voiceover** to **Off** to keep rink audio while working on a script. Review names, scores and descriptions before rendering.
5. **Preview clip** renders the selected moment with your current settings without replacing the reel. Auto-sync estimates where the goal call falls in the recording and can delay the analyst until the replay. Uncheck it to set a manual offset. Custom offsets from existing projects stay manual.
6. Save and render. Unchanged clips in `.tmp-highlights/<id>/rendered` are reused before the final stitch. Studio trims old clips over a 2 GiB per-game budget, retaining recent previews and the active render. Cached speech is stored separately.

The estimate separates generating a new script from rendering the current script. It uses approximate token counts, speech length, cached audio and [Google's standard paid rates](https://ai.google.dev/gemini-api/docs/pricing) for Gemini 4 Hydrogen and Gemini 3.8 Flash or Flash-Lite TTS. Actual bills depend on provider, retries, reasoning and account tier. Voice design, auditions and rewrites are separate requests.

```bash
npm run highlights -- 110427 --mode none --graphics
npm run highlights -- 110427 --mode duo --personality beer --script-only
npm run highlights -- 110427 --preview goal-1 --out preview.mp4
npm run highlights -- 110427 --render-only --no-graphics
```

## Using Studio & CLI Workflow

### Foundry Hockey Studio — Interactive Web UI (recommended)
With the Windows Desktop App, Studio starts automatically from your Desktop shortcut. From source, run:
```bash
npm start
```
*(Alias: `npm run studio`. Optional flags: `-- --port 3470`, `-- --no-open`, `-- --site-url https://...`)*

**Games** groups games by month. Search by team, date (for example, `2026-12-08` or `December`) or game ID. Available games default to your team. Choose **Show all games** to search other teams. Downloaded games show a video thumbnail. For published games, choose **Watch on YouTube**.

Studio keeps a local copy of both schedules. When you open Games with a saved BlackBear login, Studio refreshes listings if the last BlackBear check was at least six hours ago. **Refresh games** updates both the league schedule and BlackBear TV (past 180 days at Jersey Shore and Howell, up to 300 events per rink). After the initial sync, newly discovered games show **New** for seven days. You can download without a league ID.

**Continue where you left off** is a shortcut to the active or most recently updated unfinished game. The same game stays in **My games**. The progress bar tracks **Downloaded**, **Edited** and **Uploaded** for each saved game. Select a saved game’s name to open step 1 or use its action button to resume. To add a game, paste a BlackBear link or ID above **Available games**. Under **Download options**, uncheck **Find periods and goals after download** for a download only. Automatic preparation leaves existing edit plans intact.

If a game stays on **Loading game**, Studio retries once after five seconds. Select **Reload game** to try again without refreshing the whole page.

**Edit game** → **Review cuts and goals** opens a thumbnail timeline with period boundaries. Click a numbered marker or goal name to play from five seconds before the goal. Choose **Mark reviewed** after checking it. Use **Undo** and **Redo** to correct mistakes.

Studio saves a separate `<id>.review-draft.json` next to the video. Wait for **Draft saved** before closing the tab. **Resume review** restores your work. Choose **Save edits & return** to validate the edits and update the plan and chapters, or **Discard draft** to restore the saved plan. Save or discard a draft before rendering or re-analyzing.

Expand **Advanced editing options** to adjust timing, use audio when the scoreboard is missing, or remember timing and resolution in this browser. **Share** lets you preview chapters and publish manually or through a configured YouTube account. **Goal analytics** and **Export game data** remain available as optional tools.

For an offline UI check with simulated jobs, install Playwright Chromium and run `node scripts/check-studio-flow.mjs`. Add `--screenshots` to save local previews.

---

### Or run via CLI: All-in-one command (Download → Edit → Upload)
```bash
npm run game -- https://blackbearsports.tv/watch/110406
```
*(Or pass just the numeric ID: `npm run game -- 110406`)*

Optional flags: `--privacy public|private|unlisted`, `--skip-download`, `--skip-upload`, `--upscale [1080p|1440p|4k]`, plus `process` flags (`--date`, `--teams`, `--transition`, `--post-game`, `--end-blur`, `--chapter-lead`, `--review`, `--no-ui`, `--yes`).

---

### Or run each step individually

### Step 1: Download the game
Pass the watch URL or numeric ID:
```bash
npm run download -- https://blackbearsports.tv/watch/110406
```
- Saves to your configured Videos Folder (default `downloads/` in CLI mode or `VIDEOS_DIR` in `.env`, override per run with `--out <path>`) and extracts game metadata (`date`, `teams`, `leftTeam`, `rightTeam`) to `<id>.meta.json`.
- Automatically waits past the 15-second pre-roll ad and downloads the main `.m3u8` stream.
- Useful flags: `--headed` (watch the browser), `--sniff-only` (print stream URL without downloading), `--timeout 60`.

---

### Step 2: Cut, title, and detect goals
You can run analysis and rendering in **one command**, or **preview first** (`--analyze-only`) before rendering. Date and team names are loaded automatically from `downloads/<id>.meta.json` (any explicit `--date`, `--teams`, `--left-team`, or `--right-team` flag overrides them).

**Option A — Preview timestamps first (~45s), then render:**
```bash
npm run process -- downloads/110406.mp4 --analyze-only
npm run process -- downloads/110406.mp4 --plan downloads/110406.plan.json
```

**Option B — Analyze and render in one command:**
```bash
npm run process -- downloads/110406.mp4
```

#### Generated files in `downloads/`
| File | Purpose |
| --- | --- |
| `<id>.plan.json` | Detected period cut points, title metadata, and goal timestamps |
| `<id>.chapters.txt` | Ready-to-paste YouTube chapters (shifted `-5s` before each goal) |
| `<id>.edited.mp4` | Final edited video with intro title, cross-dissolves, and end blur |

#### Scoreboard-less fallback behavior
If a video has no on-screen scoreboard overlay (or `--force-fallback` is passed), `process` automatically runs local audio analysis and opens review:
- **No AI configured (local audio default):** Extracts broadband, horn (`200–900 Hz`), and whistle (`2.2–4.8 kHz`) audio bands to draft period segments from arena horns, mark stop-play whistle cues, and map boxscore goals onto top-3 audio-spike candidates (`audioCues` persisted in `.plan.json`). Opens the browser Cut & Goal Review UI with timeline horn/whistle ticks, jump shortcuts (`H` / `W`), clickable horn & goal candidate chips, and `+ Add goal` (or prompts cleanly in CLI with `--no-ui`).
- **AI configured (`.auth/ai.json`):** Pairs Vision contact sheets with local horn/whistle audio analysis (including `10s` safety padding before Period 1 starts), and opens Cut & Goal Review with audio cues included before rendering.

#### Common `process` flags
- `--transition <sec>` — cross-dissolve duration between periods (default: `1.0`, use `0` for hard cuts)
- `--post-game <sec>` — seconds kept after the `00:00` final buzzer for the handshake line (default: `60`)
- `--end-blur <sec>` — progressive blur-out + audio fade at the end (default: `1.5`, use `0` to disable)
- `--chapter-lead <sec>` — seconds before each detected goal for YouTube chapter links (default: `5`)
- `--analyze-only` — generate `.plan.json` and `.chapters.txt` without rendering
- `--plan <path>` — render from an existing/edited `.plan.json`
- `--review` — open the interactive timestamp review UI before rendering for all videos (even when a scoreboard is detected)
- `--no-ui` — use terminal prompts instead of the browser review UI
- `--yes`, `-y` — skip interactive review/confirmation prompts
- `--upscale [1080p|1440p|4k]` — upscale rendered output resolution (defaults to `1440p` if no resolution is specified)
- `--no-hwaccel` — disable auto-detected hardware H.264 encoding (`h264_nvenc` / `h264_qsv` / `h264_amf` on Windows, `h264_videotoolbox` on macOS) and force CPU `libx264`
- `--keep-temp` — keep intermediate `.tmp-process-*` files for debugging
- `--out <path>` — custom output `.mp4` path

---

### Step 3: Upload to YouTube
You can upload via your browser with zero Google Cloud setup, or automatically via the YouTube API if OAuth is configured:

- **Option A — Manual browser upload (no OAuth setup needed):**
  - **Studio UI (`npm start` → Step 3 Share):** Pick the **Upload in browser** tab (auto-selected when OAuth isn't configured). Click **Open YouTube Upload** (opens `youtube.com/upload` in a new tab), use **Show in folder** to select the video in Windows Explorer or **Copy file path** to paste its location into the file picker, copy the prepared **Title** and combined **Description** (note + chapters), and paste your `youtu.be/...` or `youtube.com/watch?v=...` link into **Save URL** to persist `youtubeVideoId` / `youtubeUrl` into `downloads/<id>.meta.json`.
  - **CLI:**
    ```bash
    npm run upload -- downloads/110406.edited.mp4 --manual
    ```
    Opens the review UI in **Upload in browser** mode (or prints title & description in `--no-ui` terminal mode and prompts for the resulting YouTube URL). Running `npm run upload -- <video>` without OAuth configured also defaults to manual browser mode in an interactive terminal.

- **Option B — Direct API upload (OAuth configured):**
  ```bash
  npm run upload -- downloads/110406.edited.mp4
  ```
  - Automatically sets the **Title** from `<id>.plan.json` (`<date> <teams>`), pastes `<id>.chapters.txt` into the **Description**, sets Category to **Sports**, and uploads as **`unlisted`** so you can review before publishing.
  - Saves the resulting `youtubeUrl` / `youtubeVideoId` back into `downloads/<id>.meta.json` so Step 4 (`npm run analytics`) auto-populates YouTube clip links.
  - Before uploading, lets you confirm/edit chapters in the browser review UI (or `[U]pload` / `[O]verride timestamps` / `[C]ancel` with `--no-ui`).
  - Optional flags:
    - `--manual` — use manual browser upload mode and save the YouTube URL afterwards
    - `--privacy public|private|unlisted`
    - `--title "Custom Title"`
    - `--description "Extra notes above chapters"`
    - `--chapters path/to/chapters.txt`
    - `--no-ui` — use terminal prompts instead of the browser review UI
    - `--yes`, `-y` — skip the interactive confirmation prompt

---

### Step 4: Goal Analytics & Shot Heatmap (optional)
Generates player point/assist breakdowns, xG, shot zones, pass origins, and a self-contained interactive HTML rink heatmap report from a processed game (`downloads/<id>.mp4` + `downloads/<id>.plan.json`).

**Option A — Board-First Validator & Review UI (recommended; default when no AI keys exist):**
```bash
npm run analytics -- 110413 --validate --youtube https://www.youtube.com/watch?v=...
```
- **Board-first & 100% offline capable:** Scrub each goal (`Space` or click video to Play/Pause, `,` / `.` for ±1 frame, `Left` / `Right` for ±0.5s), **click the SVG rink board** to plot the shot spot and **`Shift+Click` (or right-click)** to plot the pass origin (or drag pins to refine), pick **Scorer / A1 / A2** from official rosters, and save directly with auto-extracted FFmpeg thumbnails and zero AI credentials required. (Running `npm run analytics -- <id>` without `--validate` also opens this UI automatically if no AI keys are configured.)
- **Optional Video Markers & 4-Point Calibration:** Expand *Optional: video click markers & 4-pt ice calibration* below the video when you want crosshair video markers, **Calibrate net (4 pts)** (persisted per arena in `downloads/rink-calibrations.json` with **Show ice grid**), and **Auto-pin from video click**.
- **Optional AI Assist:** When AI providers are configured, header/form controls appear so you can analyze single goals or all remaining goals (toggle **Lock pin** to keep your manual rink coordinates intact) using your chosen provider/model, input mode (`frames` / `video` / `auto`), and reasoning effort.
- **Verification & Website Export:** Confirm goals with **Verified (`V`)** or **Verify All** (manual pins and Scorer/A1/A2 edits auto-verify; AI suggestions stay unverified until confirmed), pick the submitting **Team** or **League (official)** (`TEAM_NAME` or `--team`), optionally enter a **Game #** override (leave blank to auto-lookup from `<SITE_URL>games.json`), and click **Export v1 JSON** to validate against `analytics-v1.schema.json` and save/download `<num>-<slug>.json`.

**Option B — Review or edit an existing report:**
```bash
npm run analytics -- 110413 --review
```

**Option C — Headless CLI batch analysis:**
```bash
npm run analytics -- 110413 --provider openrouter --model openai/gpt-6.2-sol --mode frames --open
```

**Option D — Convert an existing `.analytics.json` to schema-validated `analytics-v1` website import JSON:**
```bash
npm run analytics -- --export-v1 downloads/110413-validated.analytics.json --team Sk8Balls --verified
npm run analytics -- --export-v1 downloads/110413-validated.analytics.json --team league --verified
```
- Looks up the league game number (`game.num`) and canonical team spellings from `<SITE_URL>games.json` (`SITE_URL` in `.env`, default `https://foundry-league-jsa.pages.dev/`), matching `ttsGameId` first and `blackbearId` as fallback (pass `--game-num <n>` for old seasons or offline exports).
- Validates the payload against `<SITE_URL>formats/analytics-v1.schema.json` before writing `<num>-<slug>.json` (e.g., `77-sk8balls.json`, `77-league.json`) and prints the site repo destination (`seasons/<season>/analytics/`).

#### Generated files in `downloads/`
| File | Purpose |
| --- | --- |
| `<id>.boxscore.json` | Cached official TimeToScore rosters, SOG, and goalie stats |
| `<id>.annotations.json` | Saved manual frame timestamps, video crosshairs, and locked pins |
| `rink-calibrations.json` | Saved 4-point video-to-rink homography matrices per arena/net |
| `<id>.analytics.json` | Structured per-goal & per-player analytics data |
| `<num>-<slug>.json` | Schema-validated website import JSON (`schema: "analytics-v1"`, copies to `seasons/<season>/analytics/`) |
| `<id>.analytics.html` | Self-contained 3-view interactive heatmap (`Full Rink (2 Nets)`, `Video Nets`, `1 Net`) + boxscore comparison + YouTube clip links |

#### Common `analytics` flags
- `--validate` — open the Hybrid Local Validator & Review UI (recommended everyday flow)
- `--review` — open the Review UI preloaded with an existing report or `<num>-<slug>.json` draft
- `--export-v1 <file>` — convert an existing `.analytics.json` into schema-validated `<num>-<slug>.json` for website import
- `--team <name|league>` — submitting team name or `league` (defaults to `TEAM_NAME` in `.env` from `npm run setup`)
- `--game-num <n>` — override league game number lookup from `<SITE_URL>games.json` (useful for old seasons or offline runs)
- `--verified` — mark goals `verified: true` during CLI export/analysis
- `--youtube <url|id>` — YouTube URL or 11-character video ID (auto-filled when uploaded via `npm run upload`)
- `-h`, `--help` — show CLI usage and all options

<details>
<summary>Advanced &amp; batch AI flags</summary>

- `--v1-only` — write only `<num>-<slug>.json` in headless mode (skips `.analytics.json`, `.analytics.html`, and thumbnail extraction)
- `--site-url <url>` — override `SITE_URL` from `.env` (default: `https://foundry-league-jsa.pages.dev/`)
- `--tts-game-id <id>` — override TimeToScore `game_id` for lookup and `analytics-v1` export
- `--provider <name>` / `--model <id>` — pick AI provider (`google_ai_studio`, `openrouter`, `z.ai`) and model
- `--mode <auto|video|frames>` — choose video clip vs extracted frames (default: `auto`)
- `--reasoning <low|medium|high>` — OpenRouter reasoning effort
- `--timeout <sec>` — per-request API timeout in seconds (min `10`)
- `--annotations <path>` — path to saved `.annotations.json` (in headless or validate/review mode)
- `--plan <path>` / `--meta <path>` — override `.plan.json` / `.meta.json` input paths
- `--goal <n>` / `--limit <n>` — analyze a single goal `#n` or only the first `n` goals
- `--concurrency <n>` — max concurrent goals analyzed in headless CLI mode (default: `3`, range `1..8`)
- `--out <prefix|dir|file.json>` — custom output path prefix or directory/file for v1 export
- `--open` — automatically open the generated HTML report (headless CLI mode)
- `--keep-temp` — keep `.tmp-analytics-*` temporary frame/clip files for debugging

</details>

---

## Troubleshooting

- **Windows SmartScreen says "Windows protected your PC":** Click **More info → Run anyway** when launching the installer (the open-source Windows installer is not code-signed yet).
- **Changed Videos folder (`VIDEOS_DIR`) and older games disappeared from the list:** Existing files remain in your previous Videos folder and are not moved automatically. Move the files manually into the new folder (or click **Reset** + **Save changes** to switch back).
- **`npm run analytics` says analysis plan not found:** Generate `<id>.plan.json` first with `npm run process -- downloads/<id>.mp4 --analyze-only`.
- **BlackBear sign-in** — Once you sign in inside the browser window, Studio detects the sign-in and saves your session automatically. If you're already signed in or Studio doesn't advance right away, click **Save session** or close the browser window. **Browser profile saved** means a profile exists on disk. BlackBear may still require you to sign in again if the session has expired.
- **Download finds no stream / login expired:** Run `npm run login` again to refresh your `blackbearsports.tv` session, or run `npm run download -- <url> --headed` to see what the player is doing.
- **YouTube `Error 403: access_denied`:** Make sure your Google account is listed under **Google Auth Platform → Audience → Test users** in Google Cloud Console.
- **Need to adjust a cut or goal timestamp:** Edit `downloads/<id>.plan.json`, then re-run:
  ```bash
  npm run process -- --plan downloads/<id>.plan.json
  ```
