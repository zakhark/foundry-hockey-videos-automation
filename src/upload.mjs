import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { google } from 'googleapis';
import { extractYoutubeVideoId, normalizeYoutubeUrl } from './analytics.mjs';
import { openBrowser, openReviewUI } from './review-ui.mjs';
import { getDataDir } from './paths.mjs';

function getAuthPaths(dataDir = getDataDir()) {
  const authDir = path.join(dataDir, '.auth');
  return {
    authDir,
    clientSecretPath: path.join(authDir, 'youtube-client.json'),
    tokenPath: path.join(authDir, 'youtube-token.json'),
  };
}
const REDIRECT_PORT = 42813;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/oauth2callback`;
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload'];
const YOUTUBE_UPLOAD_PAGE_URL = 'https://www.youtube.com/upload';

export function parseArgs(argv) {
  const args = {
    auth: false,
    manual: false,
    video: null,
    title: null,
    description: null,
    chapters: null,
    privacy: 'unlisted',
    target: null,
    yes: false,
    useUi: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--auth') args.auth = true;
    else if (a === '--manual') args.manual = true;
    else if (a === '--yes' || a === '-y') args.yes = true;
    else if (a === '--no-ui') args.useUi = false;
    else if (a === '--target' && argv[i + 1]) args.target = String(argv[++i]).toLowerCase();
    else if (a === '--title' && argv[i + 1]) args.title = argv[++i];
    else if (a === '--description' && argv[i + 1]) args.description = argv[++i];
    else if (a === '--chapters' && argv[i + 1]) args.chapters = argv[++i];
    else if (a === '--privacy' && argv[i + 1]) args.privacy = argv[++i];
    else if (!a.startsWith('-') && !args.video) args.video = a;
  }
  return args;
}

export function hasYoutubeOAuth(clientPath = getAuthPaths().clientSecretPath, tokenPath = getAuthPaths().tokenPath) {
  try {
    if (!fs.existsSync(clientPath) || !fs.existsSync(tokenPath)) return false;
    const clientRaw = JSON.parse(fs.readFileSync(clientPath, 'utf8'));
    const creds = clientRaw?.installed || clientRaw?.web;
    if (!creds?.client_id || !creds?.client_secret) return false;
    const tokenRaw = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
    return Boolean(tokenRaw && typeof tokenRaw === 'object' && Object.keys(tokenRaw).length > 0);
  } catch {
    return false;
  }
}

export function buildFullDescription(extraDescription, chaptersText) {
  const parts = [];
  const extra = String(extraDescription || '').trim();
  const chapters = String(chaptersText || '').trim();
  if (extra) parts.push(extra);
  if (chapters) parts.push(chapters);
  return parts.join('\n\n');
}

export function saveYoutubeMetadata(metaPath, { youtubeUrl, uploadSettings, isHighlights = false } = {}) {
  let existingMeta = {};
  if (fs.existsSync(metaPath)) {
    try {
      existingMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) || {};
    } catch {
      existingMeta = {};
    }
  }
  const mergedMeta = { ...existingMeta };
  if (uploadSettings && typeof uploadSettings === 'object') {
    if (isHighlights) mergedMeta.highlightsUploadSettings = uploadSettings;
    else mergedMeta.uploadSettings = uploadSettings;
  }
  if (youtubeUrl) {
    const videoId = extractYoutubeVideoId(youtubeUrl);
    const normalizedUrl = videoId
      ? `https://www.youtube.com/watch?v=${videoId}`
      : normalizeYoutubeUrl(youtubeUrl);
    if (isHighlights) {
      if (videoId) mergedMeta.highlightsYoutubeVideoId = videoId;
      if (normalizedUrl) mergedMeta.highlightsYoutubeUrl = normalizedUrl;
    } else {
      if (videoId) mergedMeta.youtubeVideoId = videoId;
      if (normalizedUrl) mergedMeta.youtubeUrl = normalizedUrl;
    }
  }
  fs.mkdirSync(path.dirname(metaPath), { recursive: true });
  fs.writeFileSync(metaPath, JSON.stringify(mergedMeta, null, 2) + '\n', 'utf8');
  return mergedMeta;
}

function loadOAuthClient() {
  const { clientSecretPath } = getAuthPaths();
  if (!fs.existsSync(clientSecretPath)) {
    throw new Error(
      `Missing OAuth client file at:\n  ${clientSecretPath}\n\n` +
        'Create a Desktop App OAuth 2.0 Client ID in Google Cloud Console (with YouTube Data API v3 enabled), ' +
        'download the JSON, and save it as .auth/youtube-client.json.'
    );
  }
  const raw = JSON.parse(fs.readFileSync(clientSecretPath, 'utf8'));
  const creds = raw.installed || raw.web;
  if (!creds?.client_id || !creds?.client_secret) {
    throw new Error(`Invalid OAuth client JSON in ${clientSecretPath}`);
  }
  return new google.auth.OAuth2(creds.client_id, creds.client_secret, REDIRECT_URI);
}

async function runAuth() {
  const { authDir, tokenPath } = getAuthPaths();
  fs.mkdirSync(authDir, { recursive: true });
  const oauth2Client = loadOAuthClient();

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
  });

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, REDIRECT_URI);
      if (reqUrl.pathname !== '/oauth2callback') {
        res.writeHead(404);
        res.end();
        return;
      }
      const authCode = reqUrl.searchParams.get('code');
      const err = reqUrl.searchParams.get('error');
      if (err) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end(`Authorization failed: ${err}`);
        server.close();
        reject(new Error(`Google OAuth error: ${err}`));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h2>YouTube authorization complete!</h2><p>You can close this tab and return to the terminal.</p>');
      server.close();
      resolve(authCode);
    });

    server.listen(REDIRECT_PORT, 'localhost', () => {
      console.log('Opening browser for Google YouTube authorization...');
      console.log(`If it does not open automatically, visit:\n  ${authUrl}\n`);
      openBrowser(authUrl);
    });
    server.on('error', reject);
  });

  const { tokens } = await oauth2Client.getToken(code);
  fs.writeFileSync(tokenPath, JSON.stringify(tokens, null, 2), 'utf8');
  console.log(`Saved YouTube OAuth token -> ${tokenPath}`);
}

function getAuthenticatedClient() {
  const { tokenPath } = getAuthPaths();
  const oauth2Client = loadOAuthClient();
  if (!fs.existsSync(tokenPath)) {
    throw new Error('Not authorized yet. Run: npm run yt-auth');
  }
  const tokens = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
  oauth2Client.setCredentials(tokens);
  oauth2Client.on('tokens', (newTokens) => {
    const merged = { ...tokens, ...newTokens };
    fs.writeFileSync(tokenPath, JSON.stringify(merged, null, 2), 'utf8');
  });
  return oauth2Client;
}

export function resolveMetadata(videoPath, args = {}) {
  const absVideo = path.resolve(videoPath);
  const isHighlights = args.target === 'highlights' || /\.highlights\.[^.]+$/i.test(absVideo);
  const baseStem = absVideo.replace(/(\.(?:edited|highlights))?\.[^.]+$/, '');
  const planPath = `${baseStem}.plan.json`;
  const chaptersPath = args.chapters
    ? path.resolve(args.chapters)
    : isHighlights
      ? `${baseStem}.highlights.chapters.txt`
      : `${baseStem}.chapters.txt`;

  const plan = fs.existsSync(planPath) ? JSON.parse(fs.readFileSync(planPath, 'utf8')) : null;

  let title = args.title;
  if (!title) {
    if (plan?.date && plan?.teams) title = `${plan.date} ${plan.teams}`;
    else if (plan?.teams) title = plan.teams;
    else title = path.basename(baseStem);
    if (isHighlights && !/^\[Highlights\]\b/i.test(title)) {
      title = `[Highlights] ${title}`;
    }
  }

  const descParts = [];
  if (args.description) descParts.push(args.description);
  if (fs.existsSync(chaptersPath)) {
    descParts.push(fs.readFileSync(chaptersPath, 'utf8').trim());
  }

  return {
    absVideo,
    baseStem,
    title,
    chaptersPath,
    description: descParts.join('\n\n'),
    isHighlights,
  };
}

async function confirmAndOverrideChapters(
  absVideo,
  chaptersPath,
  args,
  currentMeta,
  { oauthReady = true, uploadMode = 'api', existingYoutubeUrl = '' } = {}
) {
  if (args.useUi) {
    const chapters = fs.existsSync(chaptersPath)
      ? fs
          .readFileSync(chaptersPath, 'utf8')
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const idx = line.indexOf(' ');
            return idx === -1 ? { time: '00:00', label: line } : { time: line.slice(0, idx), label: line.slice(idx + 1) };
          })
      : [];

    const res = await openReviewUI({
      mode: 'upload',
      videoPath: absVideo,
      headerTitle: currentMeta.title,
      title: currentMeta.title,
      privacy: args.privacy,
      extraDescription: args.description || '',
      chapters,
      oauthReady,
      uploadMode,
      manualYoutubeUrl: existingYoutubeUrl,
    });

    if (!['confirm', 'manual_save', 'manual_skip'].includes(res.action)) {
      throw new Error('Upload cancelled by user.');
    }

    const updatedTitle = (res.title || currentMeta.title).trim();
    const updatedPrivacy = res.privacy || args.privacy;
    const updatedExtraDesc = typeof res.extraDescription === 'string' ? res.extraDescription.trim() : '';
    const chapterLines = (res.chapters || [])
      .map((c) => `${String(c.time || '00:00').trim()} ${String(c.label || '').trim()}`.trim())
      .filter(Boolean);
    const chaptersText = chapterLines.length > 0 ? chapterLines.join('\n') + '\n' : '';
    if (chapterLines.length > 0 || fs.existsSync(chaptersPath)) {
      fs.writeFileSync(chaptersPath, chaptersText, 'utf8');
    }

    return {
      action: res.action,
      title: updatedTitle,
      privacy: updatedPrivacy,
      extraDescription: updatedExtraDesc,
      description: buildFullDescription(updatedExtraDesc, chaptersText),
      manualYoutubeUrl: res.manualYoutubeUrl || '',
    };
  }

  const fileUri = `file:///${absVideo.replace(/\\/g, '/')}`;
  console.log('\n=== Review YouTube Upload Timestamps ===');
  console.log(`Video: ${absVideo}`);
  console.log(`Link:  ${fileUri}`);
  if (fs.existsSync(chaptersPath)) {
    const lines = fs.readFileSync(chaptersPath, 'utf8').trim().split(/\r?\n/);
    lines.forEach((line, i) => console.log(`  ${i + 1}. ${line}`));
  } else {
    console.log('  (No chapters file found)');
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log(
      '\nNote: These chapters go into the YouTube video description and can also be edited later in YouTube Studio (Video details).'
    );
    const choice = (
      await rl.question('Confirm YouTube timestamps & upload? [U]pload / [O]verride timestamps / [C]ancel (U/o/c): ')
    )
      .trim()
      .toLowerCase();

    if (choice === 'c' || choice === 'cancel') {
      throw new Error('Upload cancelled by user.');
    }

    if (choice === 'o' || choice === 'override') {
      console.log(`\nEdit ${chaptersPath} directly and type "reload", or enter line overrides (e.g. "2=07:30, 3=15:40"):`);
      const input = (await rl.question('Overrides ("reload", "line#=MM:SS", or Enter to keep): ')).trim();
      if (input && input.toLowerCase() !== 'reload' && fs.existsSync(chaptersPath)) {
        const lines = fs.readFileSync(chaptersPath, 'utf8').trim().split(/\r?\n/);
        for (const entry of input.split(',')) {
          const [idxStr, timeStr] = entry.split('=').map((s) => s.trim());
          const idx = Number(idxStr) - 1;
          if (Number.isInteger(idx) && idx >= 0 && idx < lines.length && /^\d{1,2}:\d{2}(:\d{2})?$/.test(timeStr || '')) {
            lines[idx] = lines[idx].replace(/^\S+/, timeStr);
          }
        }
        fs.writeFileSync(chaptersPath, lines.join('\n') + '\n', 'utf8');
      }
      const chaptersText = fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, 'utf8').trim() : '';
      return {
        action: 'confirm',
        title: currentMeta.title,
        privacy: args.privacy,
        extraDescription: args.description || '',
        description: buildFullDescription(args.description, chaptersText),
      };
    }
    return {
      action: 'confirm',
      title: currentMeta.title,
      privacy: args.privacy,
      extraDescription: args.description || '',
      description: currentMeta.description,
    };
  } finally {
    rl.close();
  }
}

async function runManualCliUpload({ absVideo, metaPath, title, privacy, extraDescription, description, isHighlights = false }) {
  console.log('\n=== Manual Browser Upload ===');
  console.log(`Video file: ${absVideo}`);
  console.log(`Upload URL: ${YOUTUBE_UPLOAD_PAGE_URL}`);
  console.log(`Privacy:    ${privacy}`);
  console.log(`\nTitle:\n${title}`);
  if (description) {
    console.log(`\nDescription:\n${description}`);
  }
  console.log('');

  let enteredUrl = '';
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const openAns = (await rl.question('Open https://www.youtube.com/upload in your browser now? (y/N): '))
        .trim()
        .toLowerCase();
      if (openAns === 'y' || openAns === 'yes') {
        openBrowser(YOUTUBE_UPLOAD_PAGE_URL);
      }

      while (true) {
        const raw = (await rl.question('Paste uploaded YouTube URL (or press Enter to skip saving URL): ')).trim();
        if (!raw) break;
        const vidId = extractYoutubeVideoId(raw);
        if (vidId) {
          enteredUrl = `https://www.youtube.com/watch?v=${vidId}`;
          break;
        }
        console.log('Invalid YouTube URL or 11-character video ID. Try e.g. https://youtu.be/... or https://www.youtube.com/watch?v=...');
      }
    } finally {
      rl.close();
    }
  }

  saveYoutubeMetadata(metaPath, {
    youtubeUrl: enteredUrl || undefined,
    uploadSettings: { title, privacy, extraDescription: extraDescription || '' },
    isHighlights,
  });

  if (enteredUrl) {
    console.log(`Saved YouTube URL (${enteredUrl}) -> ${metaPath}`);
  } else {
    console.log(`Saved upload metadata -> ${metaPath} (skipped YouTube URL)`);
  }
}

async function uploadVideo(args) {
  let { absVideo, baseStem, title, chaptersPath, description, isHighlights } = resolveMetadata(args.video, args);
  const metaPath = `${baseStem}.meta.json`;

  if (!fs.existsSync(absVideo)) {
    throw new Error(`Video file not found: ${absVideo}`);
  }

  const oauthReady = hasYoutubeOAuth();
  const useManual = Boolean(args.manual || (!oauthReady && !args.yes && process.stdin.isTTY));

  if (!oauthReady && !useManual) {
    throw new Error(
      'YouTube OAuth is not configured. Run manual browser upload instead:\n' +
        `  npm run upload -- "${args.video}" --manual\n` +
        'or launch Studio UI (npm start), or configure OAuth with: npm run yt-auth'
    );
  }

  let existingMeta = {};
  if (fs.existsSync(metaPath)) {
    try {
      existingMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) || {};
    } catch {}
  }

  if (args.useUi && ((!args.yes && process.stdin.isTTY) || args.manual)) {
    const confirmed = await confirmAndOverrideChapters(
      absVideo,
      chaptersPath,
      args,
      { title, description },
      {
        oauthReady,
        uploadMode: useManual ? 'manual' : 'api',
        existingYoutubeUrl: isHighlights ? (existingMeta.highlightsYoutubeUrl || '') : (existingMeta.youtubeUrl || ''),
      }
    );
    title = confirmed.title;
    args.privacy = confirmed.privacy;
    description = confirmed.description;

    if (confirmed.action === 'manual_save' || confirmed.action === 'manual_skip') {
      saveYoutubeMetadata(metaPath, {
        youtubeUrl: confirmed.action === 'manual_save' ? confirmed.manualYoutubeUrl : undefined,
        uploadSettings: {
          title,
          privacy: args.privacy,
          extraDescription: confirmed.extraDescription || '',
        },
        isHighlights,
      });
      if (confirmed.action === 'manual_save') {
        console.log(`Saved YouTube URL -> ${metaPath}`);
      } else {
        console.log(`Finished manual upload; saved upload settings -> ${metaPath}`);
      }
      return;
    }
  } else if (useManual) {
    await runManualCliUpload({
      absVideo,
      metaPath,
      title,
      privacy: args.privacy,
      extraDescription: args.description || '',
      description,
      isHighlights,
    });
    return;
  } else if (!args.yes && process.stdin.isTTY) {
    const confirmed = await confirmAndOverrideChapters(absVideo, chaptersPath, args, { title, description });
    title = confirmed.title;
    args.privacy = confirmed.privacy;
    description = confirmed.description;
  }

  const auth = getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  const fileSize = fs.statSync(absVideo).size;
  console.log(`Uploading: ${absVideo} (${(fileSize / 1024 / 1024).toFixed(1)} MB)`);
  console.log(`Title:     ${title}`);
  console.log(`Privacy:   ${args.privacy}`);
  if (description) {
    console.log(`\nDescription:\n${description}\n`);
  }

  let lastPct = -1;
  const res = await youtube.videos.insert(
    {
      part: ['snippet', 'status'],
      notifySubscribers: false,
      requestBody: {
        snippet: {
          title,
          description,
          categoryId: '17', // Sports
        },
        status: {
          privacyStatus: args.privacy,
          selfDeclaredMadeForKids: false,
        },
      },
      media: {
        body: fs.createReadStream(absVideo),
      },
    },
    {
      onUploadProgress: (evt) => {
        const pct = Math.floor((evt.bytesRead / fileSize) * 100);
        if (pct >= lastPct + 5 || pct === 100) {
          lastPct = pct;
          process.stdout.write(`\rUploading: ${pct}% (${(evt.bytesRead / 1024 / 1024).toFixed(1)} / ${(fileSize / 1024 / 1024).toFixed(1)} MB)`);
        }
      },
    }
  );

  console.log(`\n\nDone! Video URL: https://youtu.be/${res.data.id}`);

  try {
    saveYoutubeMetadata(metaPath, {
      youtubeUrl: `https://www.youtube.com/watch?v=${res.data.id}`,
      uploadSettings: {
        title,
        privacy: args.privacy,
        extraDescription: args.description || '',
      },
      isHighlights,
    });
    console.log(`Saved YouTube URL -> ${metaPath}`);
  } catch (err) {
    console.warn(`Warning: could not save YouTube URL to ${metaPath}: ${err.message}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.auth) {
    await runAuth();
    return;
  }
  if (!args.video) {
    console.error(
      'Usage:\n  npm run yt-auth\n  npm run upload -- <video.edited.mp4> [--manual] [--no-ui] [--title "..."] [--privacy unlisted|private|public] [--chapters file.txt]'
    );
    process.exit(1);
  }
  await uploadVideo(args);
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCliEntry) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
