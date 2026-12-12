import { createInterface } from 'node:readline';
import { startStudioServer } from './src/studio.mjs';

const studio = await startStudioServer({
  openInBrowser: false,
  checkUpdates: true,
  onStatus: ({ busy, label }) => {
    const clean = String(label || 'Ready').replace(/[\r\n]+/g, ' ').trim();
    console.log('STATUS ' + (busy ? 'Busy: ' : '') + clean);
  },
  onShutdown: () => process.exit(0),
  onUpdateShutdown: () => process.exit(0),
});

console.log('READY ' + studio.url);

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
