# Waveform AI

A voice-first conversational AI interface with a React/Vite client and a Node/Express API. Provider credentials stay in the server environment and are never sent to the browser.

## Requirements

- Node.js 20 or newer and npm
- A Google Gemini API key with access to the configured models
- A current browser with microphone support; use `localhost` or HTTPS for microphone access

## Setup (Windows PowerShell)

1. Install packages from the project root: `npm install`
2. If `.env` does not exist, create it from `.env.example` with `Copy-Item .env.example .env`. If it already exists, preserve its contents and add `GEMINI_API_KEY=your-key` without replacing the file.
3. Remove obsolete `OPENAI_*` entries from `.env` after revoking any exposed OpenAI key. Optionally adjust the `GEMINI_*_MODEL` settings there.
4. Start both services: `npm run dev`
5. Open `http://localhost:5173`, allow microphone access, and select **Start Talking**.

The API listens on port 8787 by default. The Vite development server proxies `/api` requests to it. The app displays setup guidance when the server is reachable but has no provider key; it does not fabricate AI responses.

## Features and boundaries

- Gemini chat responses with active conversation context through the modular server provider at `server/src/providers/gemini.ts`. Defaults are `gemini-3.5-flash-lite` for chat and fallback audio transcription, and `gemini-3.8-flash-lite-tts` for speech. Google currently lists these defaults as available on the Free tier; per-project access, quotas, and availability can vary. Model names are configurable in the server `.env`.
- Microphone waveform via Web Audio time-domain analysis, with browser echo cancellation, noise suppression, and automatic gain control requested.
- Native Web Speech recognition supplies interim/final captions when supported. If that browser API is unavailable, the app records an utterance and submits it to Gemini's multimodal input for transcription after voice activity and silence detection.
- On Vercel, fallback audio uploads are limited to 4 MiB to stay below the platform's 4.5 MB function request-body ceiling. Longer recordings can be rejected; keep turns short or use native browser speech recognition where supported.
- AI audio is generated server-side by Gemini TTS as WAV and routed through Web Audio for a playback-reactive waveform. Playback interruption invalidates older pending responses.
- Language selection controls the browser recognition locale. Recognition locale support varies by browser; AI voice pronunciation and available provider voices vary by language/model. No universal automatic language detection is promised.
- Neural visualization and transcript history are local to the current page session; they are visual/interface features, not a model's internal reasoning trace or durable memory.
- Voice input is processed by the browser's speech service when native recognition is available. If unavailable, the browser records speech and sends the utterance to Gemini. Chat text and generated speech requests also go to Google Gemini. Review applicable provider and browser policies before using sensitive information. The Gemini TTS endpoint requires the `v1beta` API version; the adapter pins this explicitly.
- The Free tier has quotas and model availability that can change. A present key only indicates local configuration; it does not prove that the configured models are enabled for that Google project. Provider requests return a specific rate-limit, key/permission, or model-unavailable error when possible.

## Deploy to Vercel

The repository root is the Vercel project root. `vercel.json` builds the existing npm workspaces, serves the Vite bundle from `client/dist`, and leaves `/api/*` routed to the catch-all serverless function in `api/[...route].ts`. That function imports the same Express app used by the local server, preserving `/api/health`, `/api/conversation`, `/api/transcribe`, and `/api/speech`.

1. Push the repository to a Git provider and import it into Vercel. Keep the Vercel **Root Directory** set to the repository root (not `client/` or `server/`).
2. In Vercel project **Settings → Environment Variables**, set `GEMINI_API_KEY` and, if desired, `GEMINI_MODEL`, `GEMINI_TRANSCRIPTION_MODEL`, and `GEMINI_TTS_MODEL`. Add them for the deployment environments you will use. Do not prefix secrets with `VITE_` and do not put them in the client workspace; Vite variables are delivered to browser code.
3. Optionally set `CLIENT_ORIGIN` to the deployed site origin if cross-origin API access is needed. The frontend normally calls same-origin `/api` endpoints, so this is not needed for the standard single-domain Vercel setup.
4. Deploy through the Vercel dashboard or Vercel CLI. Vercel runs `npm install` and `npm run build` as configured in `vercel.json`; no deployment is performed by this repository's local build.
5. After deployment, open the site over HTTPS, allow microphone access, and check `/api/health`. Browser microphone and speech recognition support still depends on the browser and its permissions.

The serverless API enforces a 4 MiB audio file limit, below Vercel Functions' 4.5 MB request-body limit to allow multipart overhead. The transcription fallback remains available for recordings under this limit; longer recordings may be rejected, so keep utterances short or use the browser's native speech recognition when available. Function execution time and resource limits depend on the Vercel plan; the configured function timeout is 60 seconds and may need to be lowered if the account plan does not allow it.

## Local development and build

- Install at the root with `npm install`.
- Copy `.env.example` to `.env` if needed and set `GEMINI_API_KEY` there for local use. `.env` is ignored by Git; never commit it.
- Run `npm run dev` at the project root. Vite serves the frontend on `http://localhost:5173` and proxies `/api` to the Express server on port 8787.
- Run `npm run build` at the root to compile the API workspace and create the production client bundle. This verifies build output only; it does not deploy or emulate Vercel.

## Security and production notes

Gemini calls and provider credentials remain server-side. Vercel environment variables are injected into the server function and are not compiled into the client. The `.env` file is excluded by `.gitignore`; use Vercel's encrypted project environment settings for deployments. This starter does not include user authentication or per-user request quotas. Before sharing it publicly, add appropriate authentication, rate limiting, privacy controls, and abuse monitoring. Provider usage may incur charges.