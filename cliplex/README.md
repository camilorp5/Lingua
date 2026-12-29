# ClipLex

ClipLex is a React/Vite language-learning app with a small Express API. The API serves YouTube clips and transcripts, Groq-powered language helpers and dictionary lookups.

Supported languages: `en`, `es`, `pt` (Brazilian Portuguese; `pt-BR` is accepted, `pt-PT` is not), `it`, `de`, `fr`, `ko` (Korean; learning only, the interface is not translated). Korean words match with any particle or ending attached (`사랑` also finds `사랑을`), because they rarely appear on their own. Every language starts with at least 10 basic words in the vault (`src/config/starterWords.js`): they are added once per profile and language, only as many as needed to reach 10, and never again if the user deletes them.

## Quick reference

All commands run from the `cliplex/` folder. Arguments for scripts go after `--`.

| I want to… | Command |
| --- | --- |
| Start the app locally | `npm run dev:server` and, in another terminal, `npm run dev` |
| Add (preload) new words | `npm run warm-cache -- --lang pt saudade "bom dia"` |
| Re-download a word from scratch | `npm run warm-cache -- --lang pt --refresh saudade` |
| Preview what a refresh would delete | `npm run warm-cache -- --lang pt --refresh --dry-run saudade` |
| Fill every word up to 15 clips, keeping the current ones | `npm run top-up-clips -- --all` |
| Fill some words up to 15 clips | `npm run top-up-clips -- --lang pt saudade chapéu` |
| Refresh the videos of every word, without banned ones | `npm run refresh-videos` |
| Refresh only some words | `npm run refresh-videos -- --lang pt saudade chapéu` |
| Ban videos by ID | `npm run refresh-videos -- --ban VIDEOID1,VIDEOID2` |
| Import deletions exported from the browser | `npm run refresh-videos -- --import deleted.json` |
| List subtitle reports sent from the app | `npm run review-subtitles` |
| Re-download the subtitles of reported videos | `npm run review-subtitles -- --regenerate VIDEOID1,VIDEOID2` (or `all`) |
| Ban / dismiss a reported video | `npm run review-subtitles -- --ban VIDEOID` / `--dismiss VIDEOID` |
| Cache videos from the preferred channels | `npm run cache-channels` |
| Pick new random videos from the preferred channels | `npm run cache-channels -- --refresh` |
| Remove videos of channels deleted from the config | `npm run cache-channels -- --prune` |
| Clear the whole local server cache | Stop the server, then `rm server/cache/clip-cache.json` |
| Run the tests | `npm test` |
| Lint | `npm run lint` |
| Build the frontend | `npm run build` (preview it with `npm run preview`) |

Every script that changes data accepts `--dry-run`, which only prints what would happen. Run `warm-cache`, `refresh-videos`, `top-up-clips`, `cache-channels` and `review-subtitles` from your own network (residential IP), with the production Qdrant variables in `.env`. See [Caches](#caches) for what each one clears.

## Structure

```text
cliplex/
├── .env.example
├── server/
│   ├── index.js                  # Express API
│   ├── config/
│   │   ├── preferredChannels.js  # preferred YouTube channels per language
│   │   └── blockedChannels.js    # YouTube channels that are never shown
│   ├── scripts/                  # warmCache, refreshVideos, cacheChannels
│   ├── services/                 # YouTube, Qdrant, Groq, banned videos, channels…
│   ├── cache/
│   │   └── clip-cache.json       # local cache (created at runtime, not in git)
│   ├── audio/pronunciations/     # en/ es/ pt/ it/ de/ → <word>.mp3
│   └── tests/
├── shared/                       # code used by both server and frontend
└── src/
    ├── App.jsx
    ├── config/
    ├── services/
    ├── hooks/
    └── components/
```

## Setup

1. Install Node.js 22 or newer and the [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) CLI (used to download subtitles).
2. Install dependencies and create your `.env`:

   ```sh
   npm install
   cp .env.example .env
   ```

3. Fill in `.env`. Every variable is described in `.env.example`:
   - `YOUTUBE_API_KEY`: YouTube Data API (search).
   - `QDRANT_URL`, `QDRANT_API_KEY` and optionally `QDRANT_COLLECTION` (default `youtube-transcripts`): where transcripts are stored.
   - `GROQ_API_KEY` and optionally `GROQ_MODEL` (default `openai/gpt-oss-20b`) and `GROQ_TRANSLATION_MODELS` (comma-separated chain for subtitle translation, default `qwen/qwen3.8-27b,openai/gpt-oss-20b,openai/gpt-oss-120b`; Groq's daily token quota is per model, so when one returns 429 the next one is used). Groq finds inflected forms of searched words, writes flashcard content and translates subtitles (the "Traducir" button on each video, `POST /api/translate-lines`). Without a key, searches match the exact word only, flashcards stay empty and subtitles are not translated. Subtitle translations are cached on disk and in the Qdrant collection `<QDRANT_COLLECTION>-translations`, so they survive Render restarts; lines that are only sound tags are skipped, a block the model mis-splits is retried in halves, and the app retries 429/5xx answers with backoff.
   - `ADMIN_TOKEN` and `CLIPLEX_ADMIN_URLS`: let the scripts clear the search cache of running servers (see [Caches](#caches)).
4. Start the API and the frontend in two terminals:

   ```sh
   npm run dev:server   # API on http://localhost:3001, restarts on file changes
   npm run dev          # Vite frontend; proxies /api to localhost:3001
   ```

Set `VITE_API_BASE_URL` when the API is hosted at a different origin. Never put credentials in a `VITE_*` variable: they end up in the browser bundle.

Requests to external services that fail show an error in the corresponding view; the app never returns made-up results.

## Adding new words

There are three ways, depending on what you need.

**From the app.** Search for the word and add it to your vault. The API searches YouTube, downloads the transcripts, stores them in Qdrant and caches the search. The vault lives in the browser (`localStorage`) of each device; there is no login.

**Preload clips with `warm-cache`.** Use this to prepare words before using them, or when the API runs on Render (Render cannot download transcripts without a proxy, see [Render deployment](#render-deployment)):

```sh
npm run warm-cache -- --lang en wardrobe overwhelmed "look forward to"
```

Put multi-word expressions in quotes. The default language is `en`. For each word the script prints how many clips are now in Qdrant and which inflected forms Groq found. Render then serves those clips from Qdrant.

**Pronunciation audio.** To give a word a recorded pronunciation, add a file to `server/audio/pronunciations/<lang>/`, named after the word: `pt/saudade.mp3`, `pt/bom dia.mp3`. See [Pronunciation audio](#pronunciation-audio).

## How a word gets its clips

Every search (from the app, `warm-cache`, `refresh-videos` and `top-up-clips`) collects up to 15 clips, in this order, and stops as soon as it has 15:

1. **Preferred channels**: up to 2 clips per cached channel video.
2. **Qdrant**: every stored transcript that contains the word, whichever search downloaded it. One clip per video.
3. **YouTube search** (spends Data API quota): a search with manual captions, a broader one including auto-generated captions, one with the word's inflected forms (verbs/adjectives), up to three with the word **in context** (everyday expressions and situations in which people say it, written by Groq: `searchPhrases.js`) and, only if clips are still missing, the second page of the broader search. One clip per video.
4. **Second moments**: if there are still fewer than 15, another moment of the same videos (at least 20 s away from the first one, with a different sentence). At most 2 clips per video.

Language check for Portuguese: YouTube Studio lets creators tag a video as "Portuguese (Portugal)", and most Brazilian channels do so by mistake without declaring the audio language. A video tagged only `pt-PT` with no audio language is therefore accepted unless its channel's country is Portugal (`excludedCountries` in `languagePolicy.js`). A video whose **audio** is declared `pt-PT`, or whose subtitle track is `pt-PT`, is still rejected.

### Words with few videos

A search that YouTube cut short (subtitles blocked with a 429, quota exhausted, half of the transcripts failing) is saved as *partial*, never as final. When a user opens the app (`/api/clips`, `/api/clips/batch`) and every 3 minutes while it stays open (`POST /api/clips/refill`), the server picks up to 3 of them, those with the fewest clips, and looks for more in the background, one at a time (`clipImprover.js`). It keeps the clips the word already has. Eligible words:

- **Words that lost videos** (deleted by a user, or removed for bad subtitles) and have fewer than 15: right away. Deleting a video also starts the search for its replacement.
- **Partial** results: after 1 hour, then 6 hours and 1, 3 and 7 days if they keep failing. Running out of YouTube quota does not count as a failure: they wait until it is renewed.
- **Complete results with fewer than 12 clips**: after 1, 7 and then every 30 days. Retries alternate between other in-context queries and the basic searches. Results saved before attempts were counted are retried the first time they are requested.

**Register of unfinished words** (`pendingWords.js`, Qdrant collection `<QDRANT_COLLECTION>-pending-words`). A word that could not be completed (deleted video with no YouTube quota left, a failed or interrupted search) is written down there. The register is shared by all users and survives restarts: the next time anyone opens the app, its words go first, whatever language that person studies. A word leaves the register when its search finishes.

These searches have their own limit per client (`RATE_LIMIT_BACKGROUND_SEARCHES_PER_HOUR`), separate from the user's new searches, and stop once half of the daily YouTube budget is spent. To improve every word at once, run `npm run top-up-clips -- --all` from your own network.

YouTube quota: a search costs 100 units, so a word that needs YouTube spends 200–700 units (the default daily quota is 10,000). Words already covered by channels and Qdrant spend nothing.

## Updating words and videos

| Situation | Command |
| --- | --- |
| Words have fewer than 15 clips and you want to keep the ones they have | `npm run top-up-clips -- --all` |
| One word has bad or wrong clips | `npm run warm-cache -- --lang pt --refresh saudade` |
| You deleted videos in the app and want replacements | `npm run refresh-videos` |
| You changed `preferredChannels.js` | `npm run cache-channels` (add `--prune` if you removed channels) |
| You changed `blockedChannels.js` | Restart the server (or redeploy) |

### Fill words up to 15 clips: `top-up-clips`

Unlike the other scripts, this one **does not clear the search cache**. It keeps every saved clip, in its current order, and only adds the missing ones until the word has 15 (`CLIPS_PER_WORD` in `server/services/clipTopUp.js`; the goal is at least 12 even after users delete some). It uses the same steps as a normal search, see [How a word gets its clips](#how-a-word-gets-its-clips).

New clips never repeat or overlap a saved one, and banned videos and blocked channels are never added (saved clips from them are dropped, since the app never shows them anyway).

```sh
npm run top-up-clips -- --lang pt saudade chapéu   # only these words
npm run top-up-clips -- --all --dry-run            # how many clips each word is missing
npm run top-up-clips -- --all                      # every saved word (search cache + Qdrant)
npm run top-up-clips -- --all --lang pt            # every saved word of one language
npm run top-up-clips -- --all --no-youtube         # only channels and Qdrant: no quota
```

It updates the local cache and the servers in `CLIPLEX_ADMIN_URLS` (via `POST /api/admin/search-clips` and `POST /api/admin/top-up-word`, which need `ADMIN_TOKEN`). If the servers have different clips saved, each one keeps its own and receives new ones until it reaches 15. Words that already have 15 clips are skipped without any search. Servers must be running this version of the API, otherwise they are skipped with a warning.

### Refresh one word: `warm-cache --refresh`

```sh
npm run warm-cache -- --lang pt --refresh --dry-run saudade   # preview
npm run warm-cache -- --lang pt --refresh saudade             # delete and download again
```

`--force` is an alias of `--refresh`. For each word it deletes:

1. In Qdrant, the videos that produce clips for that word (full transcript and intervals). The dry run lists them, and shows which other words also use each video.
2. Its searches in the local cache (`server/cache/clip-cache.json`).
3. Its searches on the servers in `CLIPLEX_ADMIN_URLS` (needs `ADMIN_TOKEN`).

Then it searches and downloads again.

### Refresh all videos: `refresh-videos`

```sh
npm run refresh-videos -- --dry-run                 # preview: words and ban count
npm run refresh-videos                              # every word with clips in Qdrant
npm run refresh-videos -- --lang pt                 # only one language
npm run refresh-videos -- --lang pt saudade chapéu  # only these words
npm run refresh-videos -- --import deleted.json     # add deletions exported from the browser
npm run refresh-videos -- --ban VIDEOID1,VIDEOID2   # ban videos by ID
```

The script:

1. Adds the videos given with `--import` or `--ban` to the global ban list.
2. Deletes every banned video from the Qdrant transcript cache.
3. For each word, clears its search cache (local and `CLIPLEX_ADMIN_URLS`) and searches again. Gaps are filled with new YouTube videos, which spends YouTube Data API quota.

### Deleted (banned) videos

Deleting a video in the app bans it globally: it is never shown, cached or downloaded again, for any word or device. The ban list lives in Qdrant (collection `<QDRANT_COLLECTION>-banned`, or `QDRANT_BANNED_COLLECTION`), so it survives Render redeploys and is shared by local servers, Render and the scripts. The app reads the list from `GET /api/clips/banned` when a profile is opened, every minute and when the tab regains focus, and hides those videos in every profile and device, including feeds that were already loaded. When a profile is opened, the browser also sends its locally saved deletions to `POST /api/clips/banned`. That picks up videos deleted before this feature existed.

To export deletions from the browser, run this in the app's developer console and save the result as a `.json` file:

```js
copy(localStorage.getItem('clipLex_blocked_videos'))
```

### Subtitle reports

The ⋮ menu of every video in the feed has **Report subtitles**. A report is stored in Qdrant (collection `<QDRANT_COLLECTION>-subtitle-reports`, or `QDRANT_SUBTITLE_REPORTS_COLLECTION`), one entry per video, with the profiles and words that reported it and a copy of the subtitle lines the user saw. 

The server reviews reports by itself in the background, when one arrives and while someone uses the app (`subtitleReviewer.js`). It downloads the subtitles again and asks Groq whether the fragment makes sense:

- Unusable subtitles: the video is banned and a replacement is searched for.
- The new subtitles are different and make sense: they replace the old ones in every word that uses the video.
- Unchanged, but reported by a second profile or again after a review: the video is banned.
- Unchanged, first report: dismissed.
- Subtitles could not be downloaded: it stays pending and is retried after a day.

You can still review them by hand:

```bash
npm run review-subtitles                         # pending reports, most reported first
npm run review-subtitles -- --all                # include reviewed ones
npm run review-subtitles -- --regenerate ID1,ID2 # delete cached transcript, re-search its words, print before/after lines
npm run review-subtitles -- --regenerate all     # every pending report
npm run review-subtitles -- --ban ID1            # subtitles can't be fixed: ban the video and refill its words
npm run review-subtitles -- --dismiss ID1        # report was wrong
```

Each action marks the report as reviewed. A new report on a reviewed video makes it pending again.

### Preferred channels

`server/config/preferredChannels.js` maps each language to YouTube channel handles, for example `pt: ['@portadosfundos']`. `npm run cache-channels` picks 10 random videos longer than 10 minutes from each channel. The videos must have subtitles in that language and must not be banned. Their transcripts go to Qdrant, in the `<QDRANT_COLLECTION>-channels` collection (or `QDRANT_CHANNELS_COLLECTION`).

When searching a word, the API looks in those videos first, with up to 2 clips per video and no repeated sentences, and then fills the rest from the other sources (see [How a word gets its clips](#how-a-word-gets-its-clips)).

```sh
npm run cache-channels -- --dry-run   # preview the random picks
npm run cache-channels                # fill channels that have fewer than 10 videos
npm run cache-channels -- --lang pt   # only one language
npm run cache-channels -- --refresh   # new random selection (replaces the old one)
npm run cache-channels -- --prune     # drop videos of channels removed from the config
```

Afterwards it clears that language's whole search cache, locally and on `CLIPLEX_ADMIN_URLS`. It costs about 12 units of YouTube Data API quota per channel.

### Blocked channels

`server/config/blockedChannels.js` lists channels whose videos are never shown, in any language: not from normal search, the cache or the preferred channels. Each entry is a handle (`'@channelname'`) or, more precisely, a channel ID (`'UCxxxxxxxxxxxxxxxxxxxxxx'`). Changes apply when the server restarts or redeploys. `cache-channels` also skips them.

## Caches

A word's clips are looked up in this order: local search cache (instant), then the permanent search results in Qdrant (a few milliseconds, survives deploys), and only then the full search (stored transcripts, then YouTube), which takes 1–9 s. The vault feed asks for all of its words in one request (`POST /api/clips/batch`), which only returns stored results. Then it searches the missing words one by one in the background.

ClipLex stores data in five places. This is what each one holds and how to clear it.

| Where | What | How to clear |
| --- | --- | --- |
| **Qdrant** (`QDRANT_COLLECTION`) | Downloaded transcripts, by video ID | Per word: `warm-cache -- --refresh`. Banned videos: `refresh-videos` |
| **Qdrant** (`…-channels`, `…-banned`) | Preferred-channel videos; global ban list | `cache-channels -- --refresh` / `--prune`. The ban list is never cleared by the scripts |
| **Qdrant** (`…-search-results`, `…-flashcards`, `…-stories`, `…-clues`) | Permanent copy of each word's finished clip list, generated flashcard content, the short stories of *Completa la historia*, and the clues of *Adivina la palabra*. They survive Render deploys, so words that were searched once stay instant | Search results are deleted together with the local searches by `warm-cache -- --refresh`, `refresh-videos`, `cache-channels -- --refresh` and the admin purge endpoint |
| **Local file** `server/cache/clip-cache.json` | Searches (30 days; "not found" 6 hours), word variants and flashcard content (180 days), per-device blocks, resolved channels | Per word: `warm-cache -- --refresh`. Everything: stop the server and delete the file. `top-up-clips` only adds clips, it never clears |
| **Browser** `localStorage` | Vault, the device profile (random ID, no login), last-session settings (language to learn, interface language), deleted videos | Developer tools → Application → Local Storage. Deleting it erases your vault |

### Clear the whole local cache

```sh
# stop npm run dev:server first, otherwise it writes the file back from memory
rm server/cache/clip-cache.json
npm run dev:server
```

The file is created again empty. Use `CLIP_CACHE_FILE` to store it elsewhere. Clearing it does not delete transcripts in Qdrant, so the next searches are fast and spend little quota.

### Clear the search cache of a deployed server

The scripts do this automatically when `.env` contains:

```sh
ADMIN_TOKEN=<same value as on Render>
CLIPLEX_ADMIN_URLS=http://localhost:3001,https://cliplex-api.onrender.com
```

To do it by hand, call the admin endpoint. Use `"word": "*"` to clear every search of a language:

```sh
curl -X POST https://cliplex-api.onrender.com/api/admin/purge-word \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"word": "saudade", "targetLang": "pt"}'
```

The endpoint only exists when the server has `ADMIN_TOKEN` set. Render's filesystem is ephemeral, so a redeploy or restart also empties that server's local cache.

## Flashcard content

When a word is added to the vault, the app saves it right away. In the background it requests `GET /api/flashcard-content?word=<word>&lang=<lang>`, which returns a default meaning (max 200 characters) and an example sentence (max 150). Groq writes both in the word's own language, in an everyday tone, without translation. They become the flashcard's default content; anything the learner edits takes precedence. Words saved earlier are filled in the same way.

Results are cached in `clip-cache.json` (`flashcards` namespace). When the model does not know a word, the endpoint returns 422 and the card stays empty and editable; that answer is cached for 7 days. Without `GROQ_API_KEY` the endpoint returns 503 and cards stay editable.

## Verbs

*Fricción → Verbos* practises the conjugation of the verbs in the vault. When the section opens, Groq says which vault words are verbs and gives their infinitive (`/api/verbs/detect`, once per word). A verb added there, as an infinitive or conjugated, is saved in the vault as an infinitive, so it also gets clips, a flashcard and games.

- **Tenses.** `shared/verbTenses.js` sets the tenses and persons of each language (the most used when speaking; for Brazilian Portuguese, for example, the future is *ir* + infinitive). Practice starts with present, past and future, and the user can switch the others on. If you change them, raise `CONJUGATION_VERSION`.
- **Tables.** Groq builds each table once (`openai/gpt-oss-120b` first) and it is stored for everyone in Qdrant (`…-conjugations`). `verbs.js` checks it before saving: number of persons, fixed auxiliaries, characters, and that every example sentence contains the form. A table with errors is requested once more. These checks cannot catch every wrong form.
- **Review.** Each verb + tense pair is reviewed after 1, 3, 7, 16 and 35 days; a mistake sends it back to the start. New pairs are multiple choice; after that the form has to be typed. Progress is stored in the browser.

## Lingua Team (chat)

The **Team** mode in the header has one public group per learning language. It needs no extra service or dependency:

- **Live messages:** the server sends them over Server-Sent Events (`GET /api/team/rooms/:lang/stream`), a normal HTTP connection that stays open. The app closes it in the background and reconnects by itself, receiving the history again.
- **Storage:** Qdrant collection `<QDRANT_COLLECTION>-team-chat`, one document per group with its last 200 messages. Older ones are dropped, so it does not grow.
- **Identity:** there are no accounts. Each device creates a random secret (`clipLex_team` in localStorage, included in the backup) and the server only publishes an ID derived from it. Nicknames are not unique, so each author also shows a short tag.
- **Moderation:** users can delete their own messages, block people on their device and report messages; three different reporters hide a message. The administrator can delete any message: `curl -X POST -H "Authorization: Bearer <ADMIN_TOKEN>" <api>/api/team/rooms/<lang>/messages/<id>/delete` (IDs are in `GET .../stream` and in the report logs).
- **Limits:** 15 messages per minute and 10 reports per hour per IP, 500 characters per message, 200 simultaneous connections (10 per IP).
- **Isolation:** the frontend is a separate chunk inside an error boundary, and `TEAM_CHAT_ENABLED=0` turns the API off.

**Conversation questions.** The *Pregunta al azar* button (or `/pregunta`, `/question`, `/pergunta`, `/domanda`, `/frage`, `/질문`) posts a random question in the group's language, avoiding the last 7 asked. There are 10 per language in `server/config/conversationQuestions.js`.

**Stop.** The *Jugar Stop* button (or `/stop`) opens a game for the group, one at a time, for 2 to 12 players. Whoever creates it chooses the categories (from the list, their own, or random), the rounds and the time. The server picks the letter, keeps the time and scores: 10 points for a unique answer, 5 if repeated, 0 if empty, with another letter or rejected by more than half of the other players. Nobody receives the others' answers until the round ends. Rules, letters and categories are in `shared/stopGame.js`, and the game in `server/services/teamGame.js`. Games live in memory: a server restart ends them. The final ranking is posted in the chat.

It assumes a single server instance: live messages are not shared between instances. There are no push notifications.

## Pronunciation audio

Put one recording per word in `server/audio/pronunciations/<lang>/`, named after the word (`pt/saudade.mp3`, `pt/bom dia.mp3`). Supported formats: mp3, m4a, aac, ogg, oga, opus, wav and webm. When the learner taps a word's 🔊 button, the app plays that file. If there is no file, it uses the browser's speech synthesis. Full sentences always use speech synthesis. Naming rules are in [`server/audio/pronunciations/README.md`](server/audio/pronunciations/README.md).

- `GET /api/pronunciations/:lang` lists the words that have audio.
- `GET /api/pronunciations/:lang/:word` serves the file, or returns 404.

The files deploy to Render with the repository, so commit them. Set `PRONUNCIATIONS_DIR` to use another folder with the same per-language layout.

## Render deployment

Render service settings (Web Service, Node):

- **Root Directory:** `cliplex`
- **Build Command:** `npm ci && mkdir -p bin && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o bin/yt-dlp && chmod +x bin/yt-dlp`
- **Start Command:** `npm run start:server`
- **Environment:** `NODE_ENV=production`, `YOUTUBE_API_KEY`, `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION` (optional), `GROQ_API_KEY` (optional), `GROQ_MODEL` (optional), `GROQ_TRANSLATION_MODELS` (optional), `ADMIN_TOKEN` (optional, enables remote cache clearing), `PROXY_URL` (recommended; `YOUTUBE_PROXY_URL` still accepted), `YT_DLP_COOKIES_FILE` (optional, pointing to a Render Secret File), `PRONUNCIATIONS_DIR` (optional), `LOG_CACHE_POINTS=1` (optional, logs every transcript checked by each search). Render supplies `PORT`.

**What is cached, and when a word is searched again.** A word's clip list is saved on disk and in Qdrant (`…-search-results`), so it survives deploys and restarts. Three cases are cached too, instead of being recomputed on every request: a *partial* result (YouTube was skipped because the new-search rate limit was exhausted) is served as is and completed in the background at most every 6 hours; a *no videos* result (404) and a list that became empty after removing videos are remembered for 7 days. Every server log line carries its origin, e.g. `[origen=http:GET /api/clips cliente=feed-inicio motivo=sin-entrada id=3fa91c]`: `cliente` comes from the app's `X-Lingua-Origin` header (`feed-inicio`, `feed-fondo`, `feed-reintento-429`, `palabra-actual`), background completions show `origen=fondo:completar-parcial` and scripts show `origen=script:<name>`.

YouTube blocks transcript requests from datacenter IPs such as Render's. The YouTube Data API (search) is not affected; transcript downloads (`youtube-transcript` and `yt-dlp`) are. The first attempt (`youtube-transcript`) always goes direct to save proxy traffic; if it fails, the `yt-dlp` fallback goes through `PROXY_URL` (a rotating residential proxy, passed with `--proxy`) and downloads only subtitles (`--skip-download`, never video or audio). Either set `PROXY_URL`, or fill Qdrant from your own network with `npm run warm-cache`. Transcripts are stored in Qdrant by video ID, so each video is downloaded once.

For a separately hosted frontend, set `VITE_API_BASE_URL` to the API origin at build time, without a trailing slash.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite frontend with hot reload |
| `npm run dev:server` | Express API, restarts on file changes |
| `npm run start:server` | Express API (production) |
| `npm run build` | Production frontend build in `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | ESLint |
| `npm test` | Server tests (`server/tests/*.test.js`) |
| `npm run warm-cache -- --lang <code> [--refresh] [--dry-run] <words...>` | Preload words into Qdrant; with `--refresh`, delete their cached videos and searches first |
| `npm run refresh-videos -- [--lang <code>] [--import <file.json>] [--ban <id,id…>] [--dry-run] [words...]` | Refresh current words' videos, never bringing back banned ones |
| `npm run review-subtitles -- [--all] [--regenerate <id,id…\|all>] [--ban <id,id…>] [--dismiss <id,id…>] [--dry-run]` | Review subtitle reports sent from the app ([Subtitle reports](#subtitle-reports)) |
| `npm run top-up-clips -- (--lang <code> <words...> \| --all [--lang <code>]) [--no-youtube] [--dry-run]` | Fill words up to 15 clips without clearing the search cache: preferred channels first, then Qdrant, then YouTube |
| `npm run warm-search-results -- [--lang <code>] [--force]` | Save the finished clip list of every word that has stored videos to Qdrant, without YouTube. Run it after changing the search logic or `SEARCH_CACHE_VERSION` |
| `npm run generate-stories -- [--lang <code>] [--count 50]` | Write short stories for the *Completa la historia* game with Groq (2–4 words that already have videos per story) and save them to Qdrant, up to `--count` per language. Incremental. The server also writes stories on demand for vault words that no stored story uses yet (up to 2 per game): words saved in the last 14 days get theirs in the same game (waits up to 15 s), older ones in the background. Each game picks the stored stories that cover the most vault words, new and red/yellow ones first, leaving stories and words already seen on that device for last |
| `npm run cache-channels -- [--lang <code>] [--refresh] [--prune] [--dry-run]` | Cache random long videos from the preferred channels |

## Security limits

The API has no accounts, so its protections focus on abuse of shared resources. All limits are per client IP and kept in memory, so they reset when the server restarts.

| Protection | Default | Env var |
|---|---|---|
| Any `/api` request | 240 per minute | `RATE_LIMIT_API_PER_MINUTE` |
| Searches that need YouTube (word not cached and not enough stored clips) | 20 per hour | `RATE_LIMIT_NEW_SEARCHES_PER_HOUR` |
| Background searches that complete words while the app is open | 20 per hour | `RATE_LIMIT_BACKGROUND_SEARCHES_PER_HOUR` |
| Flashcard content, clues and stories (Groq) | 300 per hour | `RATE_LIMIT_GROQ_PER_HOUR` |
| Subtitle translations not yet cached (Groq) | 300 per hour | `RATE_LIMIT_TRANSLATIONS_PER_HOUR` |
| Newly banned videos (delete button + browser sync) | 30 per hour | `RATE_LIMIT_BANS_PER_HOUR` |
| Subtitle reports | 30 per hour | `RATE_LIMIT_REPORTS_PER_HOUR` |
| YouTube Data API units per day, whole server (Pacific day) | 9000 | `YOUTUBE_DAILY_QUOTA_BUDGET` |

Other measures:

- Words are validated before any search or Groq call: at most 60 characters, and only letters, digits, spaces, apostrophes, hyphens and dots.
- `trust proxy` is set to 1 so Express sees the real client IP behind Render's proxy. Set `TRUST_PROXY=0` when there is no proxy.
- The API sends `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`.
- `vercel.json` adds equivalent headers to the frontend. It keeps the referrer that YouTube embeds need and allows the microphone only for the app itself.

A limited request gets HTTP 429 with a `Retry-After` header. Cached words, Qdrant results and stored flashcards keep working when the YouTube budget is exhausted.
