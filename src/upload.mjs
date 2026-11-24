import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline/promises';
import { google } from 'googleapis';
import { openBrowser, openReviewUI } from './review-ui.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const AUTH_DIR = path.join(ROOT_DIR, '.auth');
const CLIENT_SECRET_PATH = path.join(AUTH_DIR, 'youtube-client.json');
const TOKEN_PATH = path.join(AUTH_DIR, 'youtube-token.json');
const REDIRECT_PORT = 42813;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/oauth2callback`;
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload'];

function parseArgs(argv) {
  const args = {
    auth: false,
    video: null,
    title: null,
    description: null,
    chapters: null,
    privacy: 'unlisted',
    yes: false,
    useUi: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--auth') args.auth = true;
    else if (a === '--yes' || a === '-y') args.yes = true;
    else if (a === '--no-ui') args.useUi = false;
    else if (a === '--title' && argv[i + 1]) args.title = argv[++i];
    else if (a === '--description' && argv[i + 1]) args.description = argv[++i];
    else if (a === '--chapters' && argv[i + 1]) args.chapters = argv[++i];
    else if (a === '--privacy' && argv[i + 1]) args.privacy = argv[++i];
    else if (!a.startsWith('-') && !args.video) args.video = a;
  }
  return args;
}

function loadOAuthClient() {
  if (!fs.existsSync(CLIENT_SECRET_PATH)) {
    throw new Error(
      `Missing OAuth client file at:\n  ${CLIENT_SECRET_PATH}\n\n` +
        'Create a Desktop App OAuth 2.0 Client ID in Google Cloud Console (with YouTube Data API v3 enabled), ' +
        'download the JSON, and save it as .auth/youtube-client.json.'
    );
  }
  const raw = JSON.parse(fs.readFileSync(CLIENT_SECRET_PATH, 'utf8'));
  const creds = raw.installed || raw.web;
  if (!creds?.client_id || !creds?.client_secret) {
    throw new Error(`Invalid OAuth client JSON in ${CLIENT_SECRET_PATH}`);
  }
  return new google.auth.OAuth2(creds.client_id, creds.client_secret, REDIRECT_URI);
}

async function runAuth() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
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
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2), 'utf8');
  console.log(`Saved YouTube OAuth token -> ${TOKEN_PATH}`);
}

function getAuthenticatedClient() {
  const oauth2Client = loadOAuthClient();
  if (!fs.existsSync(TOKEN_PATH)) {
    throw new Error('Not authorized yet. Run: npm run yt-auth');
  }
  const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
  oauth2Client.setCredentials(tokens);
  oauth2Client.on('tokens', (newTokens) => {
    const merged = { ...tokens, ...newTokens };
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(merged, null, 2), 'utf8');
  });
  return oauth2Client;
}

function resolveMetadata(videoPath, args) {
  const absVideo = path.resolve(videoPath);
  const baseStem = absVideo.replace(/(\.edited)?\.[^.]+$/, '');
  const planPath = `${baseStem}.plan.json`;
  const chaptersPath = args.chapters ? path.resolve(args.chapters) : `${baseStem}.chapters.txt`;

  const plan = fs.existsSync(planPath) ? JSON.parse(fs.readFileSync(planPath, 'utf8')) : null;

  let title = args.title;
  if (!title) {
    if (plan?.date && plan?.teams) title = `${plan.date} ${plan.teams}`;
    else if (plan?.teams) title = plan.teams;
    else title = path.basename(baseStem);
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
  };
}

async function confirmAndOverrideChapters(absVideo, chaptersPath, args, currentMeta) {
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
    });

    if (res.action !== 'confirm') {
      throw new Error('Upload cancelled by user.');
    }

    const updatedTitle = (res.title || currentMeta.title).trim();
    const updatedPrivacy = res.privacy || args.privacy;
    const chapterLines = (res.chapters || [])
      .map((c) => `${String(c.time || '00:00').trim()} ${String(c.label || '').trim()}`.trim())
      .filter(Boolean);
    if (chapterLines.length > 0 || fs.existsSync(chaptersPath)) {
      fs.writeFileSync(chaptersPath, chapterLines.length > 0 ? chapterLines.join('\n') + '\n' : '', 'utf8');
    }
    const descParts = [];
    if (res.extraDescription && res.extraDescription.trim()) descParts.push(res.extraDescription.trim());
    if (chapterLines.length > 0) descParts.push(chapterLines.join('\n'));

    return {
      title: updatedTitle,
      privacy: updatedPrivacy,
      description: descParts.join('\n\n'),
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
      const descParts = [];
      if (args.description) descParts.push(args.description);
      if (fs.existsSync(chaptersPath)) descParts.push(fs.readFileSync(chaptersPath, 'utf8').trim());
      return {
        title: currentMeta.title,
        privacy: args.privacy,
        description: descParts.join('\n\n'),
      };
    }
    return {
      title: currentMeta.title,
      privacy: args.privacy,
      description: currentMeta.description,
    };
  } finally {
    rl.close();
  }
}

async function uploadVideo(args) {
  const auth = getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });
  let { absVideo, baseStem, title, chaptersPath, description } = resolveMetadata(args.video, args);

  if (!fs.existsSync(absVideo)) {
    throw new Error(`Video file not found: ${absVideo}`);
  }

  if (!args.yes && process.stdin.isTTY) {
    const confirmed = await confirmAndOverrideChapters(absVideo, chaptersPath, args, { title, description });
    title = confirmed.title;
    args.privacy = confirmed.privacy;
    description = confirmed.description;
  }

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

  const metaPath = `${baseStem}.meta.json`;
  try {
    const existingMeta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : {};
    const mergedMeta = {
      ...existingMeta,
      youtubeVideoId: res.data.id,
      youtubeUrl: `https://www.youtube.com/watch?v=${res.data.id}`,
    };
    fs.writeFileSync(metaPath, JSON.stringify(mergedMeta, null, 2), 'utf8');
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
      'Usage:\n  npm run yt-auth\n  npm run upload -- <video.edited.mp4> [--title "..."] [--privacy unlisted|private|public] [--chapters file.txt]'
    );
    process.exit(1);
  }
  await uploadVideo(args);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
