# ClipLex

ClipLex is a React/Vite language-learning app with a small Express API for YouTube clips, transcripts, Groq-powered language helpers, and dictionary lookups.

## Structure

```text
cliplex/
├── .env.example
├── server/
│   ├── index.js
│   ├── audio/pronunciations/   # en/ es/ pt/ it/ de/ → <palabra>.mp3
│   ├── services/
│   │   ├── groqService.js
│   │   └── youtubeService.js
│   └── cache/
│       └── clipsCache.json
└── src/
    ├── App.jsx
    ├── config/
    ├── services/
    ├── hooks/
    └── components/
```

## Setup

Install dependencies and copy `.env.example` to `.env`. Set `YOUTUBE_API_KEY`, `QDRANT_URL`, and `GROQ_API_KEY` on the server (optionally `GROQ_MODEL`, default `llama-3.3-70b-versatile`). Groq is used to find inflected forms of searched words; without a key, searches match the exact word only. The server also requires the `yt-dlp` CLI and Node.js for YouTube subtitle extraction. Set `QDRANT_API_KEY` when required by your Qdrant instance, and optionally change `QDRANT_COLLECTION`; do not expose these credentials through `VITE_*` variables.

```sh
npm install
npm run dev:server
```

In another terminal, run `npm run dev`. The Vite development server proxies `/api` requests to `http://localhost:3001`. Set `VITE_API_BASE_URL` when the API is hosted at a different origin.

Without configured API keys, curated local clips remain available. Requests to external services show an error in the corresponding view rather than returning fabricated results.

## Pronunciation audio

Put one recording per word in `server/audio/pronunciations/<lang>/`, named after the word (`pt/saudade.mp3`, `pt/bom dia.mp3`). Supported formats: mp3, m4a, aac, ogg, oga, opus, wav and webm. When the learner taps a word's 🔊 button, the app plays that file. If no file exists, it falls back to the browser's speech synthesis, as before. Full sentences always use speech synthesis. Naming rules are in [`server/audio/pronunciations/README.md`](server/audio/pronunciations/README.md).

- `GET /api/pronunciations/:lang` lists the words that have audio.
- `GET /api/pronunciations/:lang/:word` serves the file, or returns 404.

The files deploy to Render with the repository. Set `PRONUNCIATIONS_DIR` to use another folder with the same per-language layout.

## Render deployment

Render service settings (Web Service, Node):

- **Root Directory:** `cliplex`
- **Build Command:** `npm ci && mkdir -p bin && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o bin/yt-dlp && chmod +x bin/yt-dlp`
- **Start Command:** `npm run start:server`
- **Environment:** `NODE_ENV=production`, `YOUTUBE_API_KEY`, `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION` (optional), `GROQ_API_KEY` (optional), `GROQ_MODEL` (optional), `YOUTUBE_PROXY_URL` (recommended) and `YT_DLP_COOKIES_FILE` (optional, pointing to a Render Secret File), `PRONUNCIATIONS_DIR` (optional). Render supplies `PORT`.

YouTube blocks transcript requests from datacenter IPs such as Render's. The YouTube Data API (search) is not affected; transcript downloads (`youtube-transcript` and `yt-dlp`) are. Set `YOUTUBE_PROXY_URL` to a residential proxy: only transcript requests use it. Transcripts are stored in Qdrant by video ID, so each video is downloaded once.

To fill Qdrant from your own network instead, run `npm run warm-cache -- --lang en word1 word2` locally with the production Qdrant variables in `.env`.

The API stores searches and per-profile blocked videos in `server/cache/clip-cache.json` (override with `CLIP_CACHE_FILE`). Render's filesystem is ephemeral, so this file resets on each deploy or restart; the browser keeps its own copy of blocked videos. For a separately hosted frontend, set `VITE_API_BASE_URL` to the API origin at build time, without a trailing slash. Never expose credentials through a `VITE_*` variable.

## Scripts

- `npm run dev` — Vite frontend
- `npm run dev:server` — Express API with file watching
- `npm run start:server` — Express API
- `npm run build` — production frontend build
- `npm run lint` — ESLint
- `npm run warm-cache -- --lang <code> <words...>` — prefill Qdrant from your local network
- `npm run warm-cache -- --lang <code> --refresh [--dry-run] <words...>` — delete the cached videos and searches for those words (Qdrant, local cache and the servers in `CLIPLEX_ADMIN_URLS`), then download them again
