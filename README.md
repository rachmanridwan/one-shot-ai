# Content Generator

Turns a topic into a finished, publish-ready video in one guided flow — script, voice,
visuals, captions and export inside a single project, with AI at each step and approval
before anything is generated.

Self-hosted, with accounts: an owner and any members they invite. Everyone spends the
owner's API keys. One project holds one video and belongs to the person who made it.

---

## Status: full flow on mock providers; real providers unverified

The whole 11-step flow (angles → hooks → script → review → packaging → presets → voice →
visuals → music → export) is built and runs end to end on deterministic **mock** providers.
What works today:

- Project records, the guided 11-step UI, and a shared Zod schema package that the API,
  the editor and the Remotion composition all validate against.
- A Postgres-backed job queue (pg-boss, no Redis) with 7 queues, per-queue concurrency
  and retries.
- Storage behind a `StorageAdapter` with signed, time-limited URLs and HTTP Range support.
- One Remotion composition that plays in the browser Player and exports to a
  1080×1920 H.264 MP4 in the worker.
- Live job progress over SSE.
- A spend guard (`apps/server/src/spend.ts`): per-project USD ceiling
  (`VIDEO_BUDGET_USD`), idempotency keys and a ledger. Check it with `pnpm spend:selftest`.

**Not verified:** the OpenAI, ElevenLabs, fal and Higgsfield adapters compile but have
never been called against a real endpoint; treat their field names as unconfirmed. Music
has no real provider yet. The words-per-second constant (`WORDS_PER_SECOND`) has not been
calibrated against a production voice. See `docs/ROADMAP.md` for the plan and `docs/NEXT-SESSION-HANDOFF.md` for the task
queue.

## Stack

| Layer | Choice |
|---|---|
| Monorepo | pnpm workspaces — `apps/web`, `apps/server`, `packages/shared`, `packages/video` |
| Frontend | Vite + React 19 + TypeScript (SPA) |
| UI | Tailwind v4 + shadcn-style primitives, TanStack Router, TanStack Query |
| API | Hono on Node, REST + SSE |
| Validation | Zod, single source of truth in `packages/shared` |
| Database | Postgres + Drizzle ORM + drizzle-kit |
| Queue | pg-boss (Postgres) — no Redis anywhere |
| Render | Remotion (`@remotion/player` in the browser, `@remotion/renderer` in the worker) |
| Storage | Local disk behind a `StorageAdapter`; S3/R2 is a config swap later |
| Auth | Single user: env password + HMAC-signed session cookie |

Remotion is free for individuals and organisations of up to three people; the Player is
wrapped with `acknowledgeRemotionLicense`.

## Layout

```
apps/
  server/          Hono API + worker + Drizzle schema + storage + job handlers
  web/             Vite SPA
packages/
  shared/          Zod schemas, enums, duration specs, video contract
  video/           The Remotion composition — one component for Player and renderer
scripts/           Dev utilities
```

The `Scene` is the central record; `packages/shared` owns its schema so the LLM's
structured output, API validation, editor UI and render props can never drift apart.

## Quickstart (local)

Requires Node ≥ 22.12, pnpm, and a Postgres you can reach.

```bash
# 1. Postgres (either one)
brew services start postgresql@15 && createdb content_generator
# or: docker compose up -d postgres   (exposed on 5433)

# 2. Config
cp .env.example .env      # set DATABASE_URL, AUTH_PASSWORD, AUTH_SECRET

# 3. Install, migrate, run
pnpm install
pnpm db:generate          # only after changing the Drizzle schema
pnpm db:migrate
pnpm remotion:browser     # one-time: fetches headless Chromium (~140 MB)
pnpm dev                  # API :8787, worker, web :5173
```

Open <http://localhost:5173> and sign in with `OWNER_EMAIL` and `AUTH_PASSWORD` from `.env`.
These create the first owner account on the first start only; after that the password
lives in the database. The owner invites other people from the Users page (a one-time
link, no email is sent). Locked out? Run
`NEW_PASSWORD=... pnpm user:set-password <email>`.

For a single-origin setup instead of the Vite dev server:

```bash
pnpm build                # writes apps/web/dist
pnpm --filter @cg/server start
# → http://localhost:8787 serves both the API and the built SPA
```

### Docker

```bash
AUTH_PASSWORD=choose-something AUTH_SECRET=$(openssl rand -hex 32) docker compose up --build
# → http://localhost:8787
```

Four services: `postgres`, a one-shot `migrate`, `server`, `worker`. Storage is a shared
volume because the API serves the files the worker writes.

### Windows notes

Tested on Windows 11 with Node 22 and Docker Desktop.

- `corepack enable` needs admin rights under `C:\Program Files\nodejs`. Without them, use
  `npm install -g pnpm@12.15.0` (the version pinned in `package.json`) and make sure
  `%APPDATA%\npm` is on your PATH.
- Run Postgres with `docker compose up -d postgres` (start Docker Desktop first). It listens
  on **5433**, so use `DATABASE_URL=postgres://cg:cg@localhost:5433/content_generator`.
- `TTS_PROVIDER=say` is macOS-only; use `mock` or `elevenlabs`.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | API, worker and Vite dev server together |
| `pnpm build` | Builds the SPA |
| `pnpm typecheck` | `tsc --noEmit` across every package |
| `pnpm db:generate` | Generates a migration from the Drizzle schema |
| `pnpm db:migrate` | Applies migrations |
| `pnpm db:studio` | Drizzle Studio |
| `pnpm remotion:browser` | Ensures the headless browser is installed |

## How a job flows

```
browser ──POST /api/jobs──▶ Hono ──insert jobs row──▶ Postgres
                                    └──pg-boss send──▶ Postgres (pgboss schema)
                                                          │
                                             worker ◀─────┘ SKIP LOCKED
                                               │
                                    handler ───┼──▶ storage.put (disk now, R2 later)
                                               └──▶ jobs row updated
                                                          │
browser ◀────SSE /api/jobs/:id/events─────────────────────┘
browser ──GET /api/files/<key>?exp=…&sig=…──▶ signed URL, Range-aware
```

The API never blocks on work; the browser never holds an AI call open. `jobs` is the
UI's mirror of queue state — pg-boss owns execution and retries, the mirror owns what
the stepper displays.

## Verifying Phase 0

Open **Diagnostics** in the app and run both jobs:

1. **Smoke test** — enqueues a `system` job that writes a file through the storage
   adapter, reads the bytes back and returns a signed URL. Proves API → queue → worker →
   storage → browser.
2. **Render MP4** — enqueues a `render` job that bundles `packages/video`, renders the
   demo composition (3 scenes, 11.5 s, 1080×1920) and stores the MP4. Proves the
   composition → MP4 path, and that what the Player shows is what gets exported.

**Preview** plays the same composition in `@remotion/player`, with 9:16 / 16:9, karaoke
vs plain captions, and safe-area guides.

## Decisions worth knowing

- **Settings page.** Everything that is a choice or a price is set in the app, not in
  `.env`: who writes, speaks and draws (real provider or free placeholder), the model for
  each, what each costs, reasoning effort, temperature, reply cap, and the per-video budget.
  The narrator is chosen per project on the Voice step from ElevenLabs' own list, including a
  search of the Indonesian library. **`.env` keeps only secrets and plumbing** (API keys, the
  app password, database, ports); any provider, model or price lines left there are just
  starting values until you press Save on the Settings page. Prices are typed in once because
  providers do not publish them through their APIs.
- **One speaking-speed number.** `WORDS_PER_SECOND` in `packages/shared/src/formats.ts`
  (currently 1.95, measured for Bahasa Indonesia with ElevenLabs) drives the script length targets, the
  prompts and the on-screen estimates. After voicing a project with the real voice, the
  voice step shows the "Measured speaking speed"; copy that value into the constant. It
  turns amber when the gap is over 10%.
- **No Redis.** pg-boss keeps jobs in Postgres, so the whole system is one datastore to
  back up. At single-user scale the write load is irrelevant.
- **One composition.** `packages/video` is imported by the SPA *and* bundled by the
  worker. Nothing in it may read the clock, network or randomness — that constraint is
  what makes the preview trustworthy.
- **Fonts travel as URLs.** `theme.fontUrl` is served by our own API so the browser and
  headless Chromium load the identical file; `staticFile()` would resolve differently in
  each.
- **`tsx` in production.** The container runs TypeScript directly. One less build system
  for a self-hosted tool; revisit if startup time ever matters.
- **pnpm ≥ 11 needs `allowBuilds`,** not `onlyBuiltDependencies` — see
  `pnpm-workspace.yaml`.
