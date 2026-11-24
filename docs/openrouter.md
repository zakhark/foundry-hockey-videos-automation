# OpenRouter Setup (`openrouter`)

[OpenRouter](https://openrouter.ai/) gives you a single API key that can act as a backup (or primary) provider across free and paid vision models for both the scoreboard-less fallback (`npm run process`) and goal analytics (`npm run analytics`).

## 1. Create an Account & API Key
1. Open [OpenRouter](https://openrouter.ai/) and sign in.
2. Go to **Keys** (**Settings → API Keys**, or [openrouter.ai/keys](https://openrouter.ai/keys)).
3. Click **Create Key**, give it a name (e.g. `hockey-video-pipeline`), optionally set a credit limit, and copy the key (`sk-or-...`).

## 2. Credits (Free vs. Paid Models)
- **Free models** (suffix `:free`, such as `google/gemma-4-31b-it:free` and `google/gemma-4-26b-a4b-it:free`) work without adding credits, though they have stricter rate limits.
- **Paid models** (such as `google/gemini-2.5-flash` for fallback, or `openai/gpt-6.2-sol`, `qwen/qwen4-max`, and `google/gemini-4-neon` for spatial goal analytics) require adding a small prepaid credit balance under **Credits** in OpenRouter and are much more reliable for multi-image sequences.

## 3. Add to `.auth/ai.json`
Add your key under `"openrouter"` in `.auth/ai.json` (e.g., as `priority: 2` fallback behind Google AI Studio, or `priority: 1` if using OpenRouter exclusively):

```json
{
  "provider": "openrouter",
  "apiKey": "sk-or-...",
  "priority": 2,
  "models": [
    "google/gemini-2.5-flash",
    "google/gemma-4-31b-it:free",
    "google/gemma-4-26b-a4b-it:free"
  ]
}
```
