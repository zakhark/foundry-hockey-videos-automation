import fs from 'node:fs';
import path from 'node:path';

const ENV_API_KEYS = {
  google_ai_studio: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  'z.ai': 'ZAI_API_KEY',
};

const ENV_MODEL_KEYS = {
  google_ai_studio: 'GEMINI_MODEL',
  openrouter: 'OPENROUTER_MODEL',
  'z.ai': 'ZAI_MODEL',
};

export function normalizeProviderName(name) {
  const s = String(name || '').trim().toLowerCase();
  if (s === 'google_ai_studio' || s === 'gemini' || s === 'google') return 'google_ai_studio';
  if (s === 'openrouter') return 'openrouter';
  if (s === 'z.ai' || s === 'zai') return 'z.ai';
  return s;
}

export function* readEnvEntries(rootDir) {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!key) continue;
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\"/g, '"');
    }
    yield [key, val];
  }
}

export function loadEnvFile(rootDir, env = process.env) {
  for (const [key, val] of readEnvEntries(rootDir)) {
    if (!env[key]) env[key] = val;
  }
}

export function readConfiguredAiProviders({
  rootDir,
  env = process.env,
  includeRetryModels = false,
  envProviderNames = ['google_ai_studio', 'openrouter', 'z.ai'],
} = {}) {
  if (!rootDir) throw new Error('readConfiguredAiProviders requires rootDir.');
  loadEnvFile(rootDir, env);

  const aiPath = path.join(rootDir, '.auth', 'ai.json');
  const providers = [];
  if (fs.existsSync(aiPath)) {
    const raw = JSON.parse(fs.readFileSync(aiPath, 'utf8'));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.providers) ? raw.providers : [];
    list.forEach((entry, idx) => {
      if (!entry || entry.enabled === false || !entry.apiKey) return;
      const provider = normalizeProviderName(entry.provider);
      if (!provider) return;
      const config = {
        provider,
        apiKey: entry.apiKey,
        priority: Number.isFinite(Number(entry.priority)) ? Number(entry.priority) : idx + 1,
        models: Array.isArray(entry.models) && entry.models.length > 0 ? entry.models : null,
      };
      if (includeRetryModels) {
        config.retryModels = Array.isArray(entry.retryModels) && entry.retryModels.length > 0 ? entry.retryModels : null;
      }
      providers.push(config);
    });
  }

  for (const provider of envProviderNames) {
    const apiKeyName = ENV_API_KEYS[provider];
    if (!apiKeyName || !env[apiKeyName] || providers.some((p) => p.provider === provider)) continue;
    const modelKey = ENV_MODEL_KEYS[provider];
    const config = {
      provider,
      apiKey: env[apiKeyName],
      priority: providers.length + 1,
      models: modelKey && env[modelKey] ? [env[modelKey]] : null,
    };
    if (includeRetryModels) config.retryModels = null;
    providers.push(config);
  }

  providers.sort((a, b) => a.priority - b.priority);
  return providers;
}
