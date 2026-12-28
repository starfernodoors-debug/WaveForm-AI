# Waveform AI project notes

- Frontend: React + TypeScript + Vite in `client/`.
- Backend: Express + TypeScript in `server/`; all provider calls and API keys remain server-side.
- Use the existing `/api` endpoints for chat, audio transcription, speech generation, and health checks.
- Keep audio capture, recognition, inference, synthesis, and visualization behavior honest about browser/provider support; do not add mock AI responses.
- The current starter is local-development only. Do not expose it publicly without adding authentication, rate limiting, and deployment-specific CORS/security controls.
- Run `npm run build` from the project root to verify both workspaces.
