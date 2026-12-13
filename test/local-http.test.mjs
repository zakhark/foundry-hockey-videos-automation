import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { listenForBrowser } from '../src/local-http.mjs';

test('Automatic port selection retries blocked ports and releases each previous listener', async () => {
  const ports = [6000, 10080, 34123];
  const server = new EventEmitter();
  let closed = 0;
  server.listen = () => server.emit('listening');
  server.address = () => ({ port: ports.shift() });
  server.close = callback => { closed++; callback(); };
  assert.equal(await listenForBrowser(server), 34123);
  assert.equal(closed, 2);
  assert.equal(server.listenerCount('error'), 0);
  assert.equal(server.listenerCount('listening'), 0);
});

test('An occupied explicit port propagates the bind error and permits a retry', async () => {
  const server = new EventEmitter();
  server.listen = () => server.emit('error', Object.assign(new Error('Busy'), { code: 'EADDRINUSE' }));
  await assert.rejects(listenForBrowser(server, 3470), { code: 'EADDRINUSE' });
  assert.equal(server.listenerCount('listening'), 0);
  server.listen = () => server.emit('listening');
  server.address = () => ({ port: 34123 });
  assert.equal(await listenForBrowser(server), 34123);
});
