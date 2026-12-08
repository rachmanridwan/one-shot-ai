# Handoff: next session

You're picking up an existing, working project. Read this whole file first — it
is written so you need no other context. Do not re-architect; do not ask me to
restate the plan.

---

> **Machine changed (Windows 11).** The macOS paths and notes below are from the original
> machine. On Windows: the repo is at `C:\Users\rachm\Documents\programming\personal\one-shot-ai`;
> Postgres runs from `docker compose up -d postgres` on port 5433 with user/password `cg`
> (not `rachmanridwan`); `TTS_PROVIDER=say` and the macOS ffmpeg path don't exist (use
> `mock` or `elevenlabs`, and install ffmpeg only if you need probing). Setup was verified
> with mock providers only; Tasks 1–4 below still need real keys. `pnpm spend:selftest`
> passes (a settle-time race that let concurrent calls overspend was fixed in `spend.ts`).

## 0. Continuing on a different machine (written 2026-12-04)

**Read first:** `docs/ROADMAP.md` (the plan), `docs/usage-management.md` (the usage and
budget proposal and its open decisions), `docs/research/2026-12-04-styles-and-retro-workflows.md`
(sources), `docs/design/` (the Jexa redesign source).

**Set up:**

1. `git pull` on `main`. Work done up to 2026-12-04 sits in the local commits; it is only on
   GitHub once the owner has pushed it.
2. Node 22 and pnpm 11 or newer, then `pnpm install` (see the `allowBuilds` gotcha below).
3. `docker compose up -d postgres` (port 5433, user and password `cg`), then
   `pnpm db:migrate`.
4. **`.env` is not in git.** Copy `.env.example` to `.env` and fill in `AUTH_PASSWORD`, the
   `LLM_*` settings, `ELEVENLABS_API_KEY` and `FAL_KEY`. Never put keys in chat, commits or
   docs.
5. `pnpm dev` starts the API (8787), the worker and the web app (5173).
6. Check: `pnpm typecheck`, `pnpm build`, `pnpm spend:selftest`, `pnpm media:selftest`.

**What does not travel with git:** the database (projects, scenes, assets, the usage ledger,
saved Settings) and `.storage/` (voice, pictures, renders). On the machine used so far the
saved Settings were: pictures = fal, draft model `fal-ai/flux/schnell` at **0.003** per
megapixel (calibrated against fal's usage page), final model `fal-ai/flux/dev` at 0.025;
voice = ElevenLabs Multilingual v2 at $0.20 per 1,000 credits. A fresh machine starts from
`.env` values until these are saved again on the Settings page. Test projects stay behind.

**Rules for the next session:**

- No workflow (PS1, PS2, anything like them) is ever hardcoded. They are user content,
  uploaded in the app.
- Commits use `type(scope): subject` with a bullet body, and **no `Co-Authored-By` line**.
- Not yet decided (owner): the Step A usage-management go-ahead and the monthly limit, a fal
  Billing-preset key, whether to keep the JEXA branding, and the Phase 2 content-type
  design (see `docs/ROADMAP.md`, section 5 and Phase 2).
- Suggested next step: Phase 1b (usage management) if approved, otherwise Phase 2.

---

## 1. What this is

A tool for one owner and the people they invite (accounts since 2026-12-08) that turns a topic into a publish-ready vertical video
(15s → 5min, 1080×1920, **Bahasa Indonesia**) through an 11-step guided flow.
It is a personal product, not a SaaS. Output lands on short-form platforms.

Repo: `/Users/rachmanridwan/Documents/Ridwan/Projects/Content Generator`

```
apps/web        Vite + React SPA (TanStack Router, Tailwind v4, Remotion Player)
apps/server     Hono API + pg-boss worker, Drizzle/Postgres, local-disk storage
packages/shared Zod contracts — the single source of truth for every entity
packages/video  ONE Remotion composition, used by both the browser Player and the server renderer
docs/           provider-plan-review-prompt.md (the brief I sent for review)
```

## 2. How to run it

```bash
cd "/Users/rachmanridwan/Documents/Ridwan/Projects/Content Generator"
pnpm typecheck                     # must stay clean across all 4 packages
pnpm build                         # web build; must stay clean
pnpm db:migrate                    # after any schema change

# two long-running processes — start both, keep them alive
pnpm --filter @cg/server start          # API + serves built SPA → http://localhost:8787
pnpm --filter @cg/server start:worker    # pg-boss worker (7 queues)
```

- Sign in with email and password. The first owner is created on the first start from
  `OWNER_EMAIL` and `AUTH_PASSWORD` in the repo-root `.env` (default email
  `owner@localhost.localdomain`); after that the password lives in the database. Do not
  hardcode it in scripts — read it from `.env` at runtime. (Credentials pasted
  into a command line get masked by some harnesses and then silently fail auth.)
  Recover a lost password with `NEW_PASSWORD=... pnpm user:set-password <email>`.
- **Postgres is on port 5433** (not 5432). DB `content_generator`, user `rachmanridwan`.
- `.env` is loaded automatically by `apps/server/src/env.ts` (Node's
  `process.loadEnvFile`, found by walking up to `pnpm-workspace.yaml`). Restart the API and
  worker after editing it.
- Storage is `.storage/` on disk behind a `StorageAdapter` (HMAC-signed URLs).

## 3. Locked constraints — do not relitigate

- **All TypeScript.** No Python, no Go, no Next.js.
- **Postgres + Drizzle + pg-boss. No Redis.**
- **Remotion** for preview *and* render — same composition, so the export cannot
  drift from what you saw.
- ~~Single-user auth. No multi-tenancy, no user table, no billing.~~ **Changed 2026-12-08:**
  real accounts are approved (a user table, email and password login, invites, per-user
  scoping of projects and spend). Everyone spends the **owner's** API keys, so there is
  still no per-user key storage and no billing. See `docs/ROADMAP.md`, Phase M1.
- Provider selection is config (`*_PROVIDER` env vars), never a code change in a
  handler. Every capability keeps a deterministic `mock` so the pipeline runs
  with no keys and no network.

## 4. Verified state (measured, not claimed)

- Pipeline through step 6 on mock LLM: 5 angles → 4 hooks → 11 scenes /
  140 words / 61.3s vs a 60s target → self-review 7.8/10 → titles + hashtags.
- Real MP4 from the mocks: **75.8s, 1080×1920, 30fps, 8.0 MB, H.264**, rendered
  in **13.3 min** (~10× realtime) on an M4 MacBook.
- Signed URLs: valid → 200, tampered sig → 403, missing sig → 403.
- `pnpm typecheck` clean ×4, `pnpm build` clean.
- 7 pg-boss queues exist: `llm tts image video music render system`.
- Test project id: `8fd86913-4a0e-4beb-8c22-9148c3d0a334` — 11 scenes, 44 image
  assets (4 versions × 11), 11 voice takes, 1 music bed.

The sample video is deliberately ugly (macOS `say` voice, flat SVG circles,
synthesized chord bed). That was the mocks proving the plumbing. Judge nothing
about content quality from it.

## 5. Written but NEVER executed

These files compile, and **no request has ever reached a real endpoint**:

- `apps/server/src/providers/openai.ts` — OpenAI-compatible chat completions
- `apps/server/src/providers/elevenlabs.ts` — `/v1/text-to-speech/{id}/with-timestamps`
- `apps/server/src/providers/fal.ts` — FLUX queue (submit → poll → download)
- `apps/server/src/providers/higgsfield.ts` — image-to-video, async lifecycle

Treat every field name in them as a guess. The first real call will probably
need one or two corrections. Fix them against actual responses; do not "improve"
them speculatively.

## 6. Decisions already made — implement these, don't re-decide

| Capability | Decision | Note |
|---|---|---|
| Script / hooks / review / packaging | **OpenAI GPT** | Key supplied by the user. Keep behind the adapter so the model is swappable. |
| Voiceover | **ElevenLabs**, start on **Flash/Turbo** tier | Listen to Indonesian output *before* paying for Multilingual. Verify the live per-1k-char price — the number in `.env.example` may be a promo rate. |
| Voiceover fallback | **Azure TTS `id-ID`** | Only if ElevenLabs Indonesian doesn't clearly win a blind listen. Azure has word-boundary events and a free tier. |
| Visuals | **FLUX on fal** — `schnell` for 2–3 candidates/scene, `dev` for the pick | Already implemented. |
| Motion clips | **Superseded (2026-12-08):** generated talking clips now exist as the `clips` pipeline (Seedance via fal, about $0.11/s at 480p). The narrated pipeline still uses Ken Burns, and animating stills stays an experimental path. | **Higgsfield is NOT a core provider.** It overlaps with fal and needs a public URL. Keep `higgsfield.ts` as an experimental path behind `VIDEO_MOTION`, unadvertised. |
| Music | Lyria *or* Stable Audio — undecided | Hear a sample from each, then pick. Not wired yet. |
| Render | Local Remotion | 13 min/video today. |

**Cost envelope:** $0.20–0.40 per video at MVP; $0.60–1.10 with hook-scene
motion. At 20 videos/month that's under $10 either way.

## 7. The agreed fix for the duration bug (do this before spending)

Symptom: scripts are budgeted at **2.3 words/sec** but real TTS speaks **~1.84**,
so a 60s target produced a **76s** video (~26% over).

Agreed approach, in order:

1. **Recalibrate the WPS constant from measured audio**, not from theory. The
   composition already trusts `scene.actualSeconds` from the real WAV duration —
   the script budget is what's wrong.
2. **Generate voice before any paid visuals**, so scene lengths are real before
   images are bought. The step order (voice = step 8, visuals = step 9) already
   does this; keep it that way.
3. Use **TTS `speed` only for small residual corrections**, not as the primary
   mechanism. Slowing/speeding speech to hit a stopwatch is audible.

## 8. Your task queue, in order

> **Current plan (2026-12-04): see `docs/ROADMAP.md`.** Tasks 0–4 below are the original
> bring-up queue and are done (fal pictures, real voice, music and a full MP4 verified end to
> end, about $0.14 recorded for a 15s video). The next work is the roadmap's phases: estimator
> accuracy → style choices as data → user workflows → generated clips. Its ground rules
> override sections 6 and 10 where they conflict (motion clips via fal video, composition
> changes for clips). **Never hardcode a workflow such as the PS1/PS2 SOPs:** they are
> user content uploaded in the app.

**Task 0 — spend guards first, before a single paid call.**
A per-video USD budget that hard-fails a job before submission; an idempotency
key on every paid request; capped retries with backoff (a retry storm is the only
way this plan gets expensive). Every call already writes a `usage_logs` row —
make the budget check read from it.

> **Status (2026-12-04):** Tasks 1, 2 and 3 are done on this machine. Real OpenAI (`gpt-6-luna`,
> ~$0.002 of text per 60s video), ElevenLabs (Flash v2.5 / Multilingual v2, real Indonesian
> narration at 1.96 words/s) and fal (FLUX schnell pictures, about $0.01 each at the prices
> recorded) all work, and a full 15s MP4 was made end to end for about $0.14 recorded. Model,
> prices, reasoning effort, provider and voice model are set on the Settings page, as are the
> pictures provider/models/prices and the per-video budget; the narrator is chosen per project
> on the Voice step. Music is still the free placeholder.

**Task 1 — verify the LLM adapter.** `LLM_PROVIDER=openai`, `LLM_API_KEY`,
`LLM_BASE_URL`, `LLM_MODEL` (ask the user for the exact model id; do not guess a
model string), plus `LLM_INPUT_USD_PER_1M` and `LLM_OUTPUT_USD_PER_1M` from the
provider's pricing page: the app refuses to start a real LLM without prices, because a
zero price switches the spend guard off. `LLM_MAX_OUTPUT_TOKENS` caps reply length and
`LLM_TEMPERATURE` may be left empty for models that reject it. Run steps 2–6 for real, on
a throwaway project. Fix the adapter.
Confirm Bahasa Indonesia quality is acceptable — if it isn't, say so with examples.

**Task 2 — verify the voice adapter.** `TTS_PROVIDER=elevenlabs` +
`ELEVENLABS_API_KEY` + `ELEVENLABS_VOICE_ID`. Confirm the response actually
returns alignment, that word timings line up with what you hear, and that
`TTS_SPEED` is accepted by the chosen model. Recalibrate the WPS constant from
the result.

**Task 3 — verify the image adapter.** `IMAGE_PROVIDER=fal` + `FAL_KEY`. Generate
candidates for a few scenes, fetch them, confirm bytes are a real image and the
signed URL serves them. Then address consistency: one shared style prompt and a
stable seed per scene is the baseline; if characters drift across 11 scenes,
that is the known biggest risk and worth reporting before any workaround.

**Task 4 — one complete real video.** All three providers, one project, export
the MP4. Verify duration is within tolerance, captions are legible, audio levels
are sane. Report actual cost from `usage_logs` against the $0.20–0.40 estimate.

**Definition of done:** a real MP4 exists, produced end-to-end by real providers,
with a logged cost, and every adapter corrected against a real response. Nothing
else matters this session.

## 9. Gotchas that will waste your time

- `pnpm` ≥11 needs `allowBuilds` in `pnpm-workspace.yaml`; `pnpm install` fails
  with `ERR_PNPM_IGNORED_BUILDS` otherwise.
- **No `ffmpeg` on PATH.** Use `~/.hermes/tools/ffmpeg-9.0.1-darwin-arm64/ffmpeg`
  for frame extraction or probing.
- Don't background long-running processes with `nohup`/`disown` — the harness
  blocks it. Use the proper background-process facility so the process is tracked.
- Docker BuildKit fails on this machine (`DeadlineExceeded` on registry metadata).
  `DOCKER_BUILDKIT=0 docker build` works. The compose stack is unverified under
  amd64-on-arm64 emulation — ignore Docker this session.
- Regenerating a scene's visuals now **selects the first new candidate**. Older
  versions are kept and remain selectable, so nothing is lost.
- `PUBLIC_BASE_URL` must be a *reachable* address, not localhost, for anything
  an external provider has to fetch.

## 10. Do not

- Do not commit secrets. Keys go in `.env`, which is not tracked.
- Do not brand the product "FIWB". **Changed 2026-12-08:** the JEXA logo and the
  "PT Jexa Progresi Teknologi" footer from the redesign are intended and stay.
- Do not add Redis, a queue UI, or a provider abstraction layer beyond the existing
  one-function-per-capability adapters. (Multi-user accounts are now approved, see §3.)
- (Superseded 2026-12-08.) The composition now plays a clip with its own audio (`clipHasAudio`); see ROADMAP Phase 4b.
- Do not spend money on visuals before the script is approved — the quality gate
  in front of paid generation is the product's whole economic argument.

## 11. How I want results reported

Facts with numbers, then what's still broken. If an adapter needed three fixes
to work, say what they were. If Indonesian output from GPT is mediocre, say that
plainly rather than declaring success — I'd rather know now than after 20 videos.
