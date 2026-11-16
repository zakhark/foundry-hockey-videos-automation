# Hockey Video Pipeline

Automates your post-game workflow from `blackbearsports.tv` to YouTube:
1. **Download** the game stream (replacing manual `cat-catch` sniffing and skipping pre-roll ads)
2. **Edit & mark goals** (cuts warmups, intermissions, and trailing next-game footage; adds cross-dissolves, 8-second intro title, handshake-line end trim, end blur-out, and YouTube goal timestamps)
3. **Upload to YouTube** (sets title, chapters in description, and `unlisted` privacy by default)

---

## Part 1: One-Time Setup

### 1. Install dependencies
Make sure **Node.js**, **`yt-dlp`**, and **`FFmpeg`** are installed:
```powershell
winget install yt-dlp.yt-dlp
winget install Gyan.FFmpeg
```
*(Restart your terminal after `winget install` so `yt-dlp` and `ffmpeg` are on `PATH`.)*

Then in this project folder, install Node packages and Playwright's Chromium browser:
```powershell
npm install
npx playwright install chromium
```

### 2. Log in to `blackbearsports.tv` (once)
```powershell
npm run login
```
A browser window opens to `blackbearsports.tv`. Sign in normally, then press **Enter** in the terminal (or close the browser). Your session is saved in `.auth/browser-profile/`.

### 3. Set up YouTube Uploader (once)
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create/select a project.
2. Enable **YouTube Data API v3** (**APIs & Services → Library**).
3. Configure **Google Auth Platform** (click **Get started** if prompted):
   - **App Information:** any App name (e.g. `Hockey Uploader`) + your email
   - **Audience:** **External**
   - **Contact Information:** your email → **Create**
4. Under **Google Auth Platform → Audience → Test users**, click **+ Add users** and add the Google/YouTube email you upload with.
5. Under **Google Auth Platform → Clients → + Create client**:
   - Application type: **Desktop app**
   - Click **Create → Download JSON** and save the file as:
     ```text
     .auth/youtube-client.json
     ```
6. Authorize your YouTube account once:
   ```powershell
   npm run yt-auth
   ```
   Sign in with your Google account (click **Continue** on the *"Google hasn't verified this app"* screen). Your refresh token is saved to `.auth/youtube-token.json`.

### 4. Set up AI Fallback (optional, for games without an on-screen scoreboard)
When a video has no digital scoreboard overlay, `src/process.mjs` automatically switches to `src/fallback.mjs`, which combines vision models with arena-horn and whistle/cheer audio analysis.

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

- **Supported `provider` values:** `"google_ai_studio"` (aliases: `"gemini"`, `"google"`) and `"openrouter"`.
- **Setup guides:**
  - [Google AI Studio setup (create project & API key)](docs/google-ai-studio.md)
  - [OpenRouter setup (create account & API key)](docs/openrouter.md)
- **Recommended `google_ai_studio` order:** `gemini-3.8-flash` (fastest and most consistent on contact sheets) → `gemini-3.7-flash` → `gemini-4-hydrogen` → `gemini-2.5-pro` → `gemini-flash-latest`. Use `retryModels` (`gemini-2.5-pro` → `gemini-4-hydrogen`) for coarse-period count retries.
- **Recommended `openrouter` order:** `google/gemini-2.5-flash` (paid, low cost) → `google/gemma-4-31b-it:free` → `google/gemma-4-26b-a4b-it:free`.
- **Optional fields:** Set `"enabled": false` to temporarily disable a provider without deleting it. Top-level array syntax `[{ "provider": ... }]` is also supported, and `GEMINI_MODEL` / `OPENROUTER_MODEL` in `.env` override the model list when set.

---

## Part 2: Per-Game Workflow

### All-in-one command (Download → Edit → Upload)
```powershell
npm run game -- https://blackbearsports.tv/watch/110406
```
*(Or pass just the numeric ID: `npm run game -- 110406`)*

Optional flags: `--privacy public|private|unlisted`, `--skip-download`, `--skip-upload`, plus any `process` flags (`--date`, `--teams`, `--transition`, `--post-game`, `--end-blur`, `--chapter-lead`).

---

### Or run each step individually

### Step 1: Download the game
Pass the watch URL or numeric ID:
```powershell
npm run download -- https://blackbearsports.tv/watch/110406
```
- Saves to `downloads/110406.mp4` (override with `--out <path>`) and extracts game metadata (`date`, `teams`, `leftTeam`, `rightTeam`) to `downloads/110406.meta.json`.
- Automatically waits past the 15-second pre-roll ad and downloads the main `.m3u8` stream.
- Useful flags: `--headed` (watch the browser), `--sniff-only` (print stream URL without downloading), `--timeout 60`.

---

### Step 2: Cut, title, and detect goals
You can run analysis and rendering in **one command**, or **preview first** (`--analyze-only`) before rendering. Date and team names are loaded automatically from `downloads/<id>.meta.json` (any explicit `--date`, `--teams`, `--left-team`, or `--right-team` flag overrides them).

**Option A — Preview timestamps first (~45s), then render:**
```powershell
npm run process -- downloads/110406.mp4 --analyze-only
npm run process -- downloads/110406.mp4 --plan downloads/110406.plan.json
```

**Option B — Analyze and render in one command:**
```powershell
npm run process -- downloads/110406.mp4
```

#### Generated files in `downloads/`
| File | Purpose |
| --- | --- |
| `<id>.plan.json` | Detected period cut points, title metadata, and goal timestamps |
| `<id>.chapters.txt` | Ready-to-paste YouTube chapters (shifted `-5s` before each goal) |
| `<id>.edited.mp4` | Final edited video with intro title, cross-dissolves, and end blur |

#### Scoreboard-less fallback behavior
If a video has no on-screen scoreboard overlay, `process` displays a notification banner:
- **AI configured (`.auth/ai.json`):** Runs AI + audio detection (including `10s` safety padding before Period 1 starts), shows the video link and **raw** period/goal timestamps, and asks you to **[P]roceed**, **[O]verride** (edit `.plan.json` or enter inline overrides), or **[C]ancel** before rendering.
- **No AI configured:** Asks whether to **skip editing and upload the raw video as-is** (`npm run game` handles this automatically).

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
- `--keep-temp` — keep intermediate `.tmp-process-*` files for debugging
- `--out <path>` — custom output `.mp4` path

---

### Step 3: Upload to YouTube
```powershell
npm run upload -- downloads/110406.edited.mp4
```
- Automatically sets the **Title** from `<id>.plan.json` (`<date> <teams>`), pastes `<id>.chapters.txt` into the **Description**, sets Category to **Sports**, and uploads as **`unlisted`** so you can review before publishing.
- Before uploading, displays the video link and YouTube timestamps and lets you **[U]pload**, **[O]verride timestamps**, or **[C]ancel**.
- Optional flags:
  - `--privacy public|private|unlisted`
  - `--title "Custom Title"`
  - `--description "Extra notes above chapters"`
  - `--chapters path/to/chapters.txt`
  - `--yes`, `-y` — skip the interactive YouTube timestamp confirmation prompt

---

## Troubleshooting

- **Download finds no stream / login expired:** Run `npm run login` again to refresh your `blackbearsports.tv` session, or run `npm run download -- <url> --headed` to see what the player is doing.
- **YouTube `Error 403: access_denied`:** Make sure your Google account is listed under **Google Auth Platform → Audience → Test users** in Google Cloud Console.
- **Need to adjust a cut or goal timestamp:** Edit `downloads/<id>.plan.json`, then re-run:
  ```powershell
  npm run process -- --plan downloads/<id>.plan.json
  ```
