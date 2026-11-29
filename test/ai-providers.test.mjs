import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { loadEnvFile, readConfiguredAiProviders } from '../src/ai-providers.mjs';
import { collectSetupStatus } from '../src/setup.mjs';

function fixtureDir(t) {
  const rootDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'hockey-ai-config-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  return rootDir;
}

test('loadEnvFile preserves nonempty environment values and parses quoted settings', (t) => {
  const rootDir = fixtureDir(t);
  const env = { TEAM_NAME: 'existing', SITE_URL: '' };
  loadEnvFile(rootDir, env);
  assert.deepEqual(env, { TEAM_NAME: 'existing', SITE_URL: '' });

  fs.writeFileSync(path.join(rootDir, '.env'), '# config\r\nTEAM_NAME=other\r\nSITE_URL="https://example.com/?a=b"\r\nTEST_LABEL="a \\"quote\\""\r\nignored\r\n');
  loadEnvFile(rootDir, env);
  assert.deepEqual(env, {
    TEAM_NAME: 'existing',
    SITE_URL: 'https://example.com/?a=b',
    TEST_LABEL: 'a "quote"',
  });
});

test('loadEnvFile ignores empty keys and takes the first nonempty duplicate', (t) => {
  const rootDir = fixtureDir(t);
  fs.writeFileSync(path.join(rootDir, '.env'), '=bad\nTEAM_NAME=\nTEAM_NAME=first\nTEAM_NAME=last\n');
  const env = {};
  loadEnvFile(rootDir, env);
  assert.deepEqual(env, { TEAM_NAME: 'first' });
});

test('setup status takes the last duplicate value from the file', (t) => {
  const rootDir = fixtureDir(t);
  fs.writeFileSync(path.join(rootDir, '.env'), 'TEAM_NAME=first\nTEAM_NAME="last team"\n');
  assert.equal(collectSetupStatus(rootDir).envFile.teamName, 'last team');
});

test('null AI config uses environment fallbacks', (t) => {
  const rootDir = fixtureDir(t);
  fs.mkdirSync(path.join(rootDir, '.auth'));
  fs.writeFileSync(path.join(rootDir, '.auth', 'ai.json'), 'null');
  const env = { GEMINI_API_KEY: 'gemini-fixture' };
  assert.deepEqual(readConfiguredAiProviders({ rootDir, env }), [
    { provider: 'google_ai_studio', apiKey: 'gemini-fixture', priority: 1, models: null },
  ]);
});

test('AI config keeps priority, aliases, and workflow-specific environment fallbacks', (t) => {
  const rootDir = fixtureDir(t);
  const env = {
    GEMINI_API_KEY: 'unused-fixture',
    OPENROUTER_API_KEY: 'router-fixture',
    OPENROUTER_MODEL: 'router-model',
    ZAI_API_KEY: 'zai-fixture',
  };
  fs.mkdirSync(path.join(rootDir, '.auth'));
  const configPath = path.join(rootDir, '.auth', 'ai.json');
  const providers = [
    { provider: ' Gemini ', apiKey: 'gemini-fixture', priority: '10', models: ['fast'], retryModels: ['retry'] },
    { provider: 'openrouter', apiKey: 'disabled-fixture', enabled: false },
    { provider: 'zai' },
  ];
  fs.writeFileSync(configPath, JSON.stringify({ providers }));

  const analytics = readConfiguredAiProviders({ rootDir, env });
  assert.deepEqual(analytics.map(({ provider }) => provider), ['openrouter', 'z.ai', 'google_ai_studio']);
  assert.deepEqual(analytics[0].models, ['router-model']);
  assert.equal(analytics[2].apiKey, 'gemini-fixture');
  assert.equal(analytics[2].priority, 10);
  assert.equal('retryModels' in analytics[2], false);

  fs.writeFileSync(configPath, JSON.stringify(providers));
  const fallback = readConfiguredAiProviders({
    rootDir,
    env,
    includeRetryModels: true,
    envProviderNames: ['google_ai_studio', 'openrouter'],
  });
  assert.deepEqual(fallback, [
    { ...analytics[0], retryModels: null },
    { ...analytics[2], retryModels: ['retry'] },
  ]);
});
