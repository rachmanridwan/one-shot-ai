# Content Generator

Turns a topic into a finished, publish-ready video in one guided flow — script, voice,
visuals, captions and export inside a single project, with AI at each step and approval
before anything is generated.

Single-user, self-hosted. One project holds one video.

---

## Status: Phase 0 complete

The plumbing is real and verified end to end. What works today:

- Project records (topic, duration, platform, aspect, language, mode) persisted in Postgres.
- One shared Zod schema package that the API, the editor and the Remotion composition all
  validate against.
- A Postgres-backed job queue (pg-boss, no Redis) with per-queue concurrency and retries.
- Storage behind a `StorageAdapter` with signed, time-limited URLs and HTTP Range support.
- A working Remotion render: the same composition that plays in the browser Player
  exports to a 1080×1920 H.264 MP4 in the worker.
- Live job progress over SSE.

Not built yet: steps 2–11 of the flow (angles, hooks, script, review, packaging, presets,
voice, visuals, music, export UI). Those are Phases 1–4.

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

Open <http://localhost:5173> and sign in with `AUTH_PASSWORD` from `.env`.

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
