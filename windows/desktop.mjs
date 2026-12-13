import fs from 'node:fs';
import { createInterface } from 'node:readline';
import { startStudioServer } from './src/studio.mjs';

const rawIdleMs = Number(process.env.FOUNDRY_IDLE_TIMEOUT_MS);
const idleTimeoutMs = Number.isFinite(rawIdleMs) && rawIdleMs > 0 ? rawIdleMs : 10 * 60 * 1000;

function writeLauncherLine(line) {
  fs.writeSync(1, String(line) + '\n');
}

const studio = await startStudioServer({
  openInBrowser: false,
  checkUpdates: true,
  idleTimeoutMs,
  onStatus: ({ busy, label }) => {
    const clean = String(label || 'Ready').replace(/[\r\n]+/g, ' ').trim();
    writeLauncherLine('STATUS ' + (busy ? 'Busy: ' : '') + clean);
  },
  onNotify: message => writeLauncherLine('NOTICE ' + message),
  onVideosDir: (dir) => {
    if (dir) {
      writeLauncherLine('VIDEOS ' + dir);
    }
  },
  onUpdateReady: (installerPath) => {
    if (!installerPath || !fs.existsSync(installerPath)) {
      throw new Error('Verified update installer file is missing.');
    }
    writeLauncherLine('UPDATE ' + installerPath);
  },
  onShutdown: () => process.exit(0),
  onUpdateShutdown: () => process.exit(0),
});

writeLauncherLine('READY ' + studio.url);

const commands = createInterface({ input: process.stdin });
commands.on('line', (line) => {
  if (line.trim() === 'exit' && !studio.isBusy()) {
    studio
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  }
});

studio.server.once('close', () => {
  commands.close();
  process.stdin.destroy();
});
