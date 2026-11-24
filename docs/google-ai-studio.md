# Google AI Studio Setup (`google_ai_studio`)

Use Google AI Studio to get a Gemini API key for the scoreboard-less fallback analyzer (`src/fallback.mjs`) and AI goal analytics (`src/analytics.mjs`).

## 1. Create a Google Cloud Project (if you don't have one)
1. Open [Google Cloud Console](https://console.cloud.google.com/) and sign in.
2. Click the project selector at the top → **New Project**.
3. Give it a name (e.g. `hockey-video-pipeline`) and click **Create**.

## 2. Create an API Key in Google AI Studio
1. Open [Google AI Studio](https://aistudio.google.com/) and sign in with the same Google account.
2. Click **Get API key** (in the left sidebar) → **Create API key**.
3. Select the Google Cloud project you created above (or create one directly from the prompt) and copy the generated key (`AIza...`).

## 3. Optional: Enable Pre-Paid / Pay-As-You-Go Billing
Free-tier Gemini keys have tight per-minute and daily rate limits that can trigger `429` errors when scanning full-game contact sheets.
- In Google AI Studio → **API keys**, click **Set up billing** next to your project (or link a billing account in Google Cloud Console under **Billing**).
- A single game using `gemini-3.8-flash` typically costs only a few cents.

## 4. Add to `.auth/ai.json`
Add your key under `"google_ai_studio"` in `.auth/ai.json`:

```json
{
  "provider": "google_ai_studio",
  "apiKey": "AIza...",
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
}
```

For `npm run analytics`, `gemini-3.8-flash`, `gemini-3.1-pro-preview`, and `gemini-4-hydrogen` are recommended (`gemini-2.5-pro` is deprecated on newer API keys).
