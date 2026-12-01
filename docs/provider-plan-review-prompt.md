# Second opinion wanted: provider plan for an AI content generator

I'm building a tool that turns a topic into a publish-ready short vertical video
(15s → 5min, 1080×1920, Bahasa Indonesia). Phases 0–2 are built and verify
end-to-end with **mock providers**. I'm now about to spend real money on
third-party AI providers and I want an outside critique of the plan before I do.

Please be blunt. I'd rather hear "this part is wrong" now than after I've built
the integration. I am not interested in a rewrite of the stack — see "locked
constraints" — but I am very interested in being told a specific decision is bad.

---

## The product

An 11-step guided flow, 4 phases:

| Phase | Steps | Output |
|---|---|---|
| Idea | 1–3 | topic → angle → hook |
| Content | 4–6 | script (scene-by-scene narration) → AI self-review → packaging (title, caption, hashtags) |
| Visualization | 7–9 | style → voiceover → per-scene visuals |
| Finishing | 10–11 | music → preview + MP4 export |

`Scene` is the central record. Every AI output is regenerable at the smallest
unit, last 5 versions are kept, and editing upstream marks downstream work stale
rather than deleting it. There is a **quality gate before any paid media
generation**: nothing is spent until the script and review are approved.

Single user, local-first today, a mini PC will act as the VPS later.

## Locked constraints (don't relitigate these)

- **All TypeScript.** pnpm monorepo: `apps/web` (Vite + React SPA), `apps/server`
  (Hono), `packages/shared` (Zod contracts), `packages/video` (one Remotion
  composition shared by the in-browser Player and the server renderer).
- **Postgres + Drizzle, pg-boss for jobs. No Redis.**
- **Remotion** for both preview and render, so what you see is what you export.
- **Single-user auth** (env password + signed cookie). No multi-tenancy.
- Output language is Indonesian; the builder is one person, not a team.
- Local disk storage behind a `StorageAdapter` interface (signed URLs, HMAC).

## Verified state (not aspirational — I ran these)

- Full pipeline through step 6 with mock LLM: 5 angles → 4 hooks → 11 scenes /
  140 words / 61.3s against a 60s target → self-review 7.8/10 → 3 titles + 4 hashtags.
- Real MP4 render: 75.8s, 1080×1920, 30fps, 8.0 MB, H.264. **Render took 13.3
  minutes** on an M4 MacBook (≈10× realtime).
- Signed asset URLs: valid → 200, tampered signature → 403, missing → 403.
- Provider adapters written for ElevenLabs, fal/FLUX and Higgsfield; all
  config-gated. **None of them has ever hit a real endpoint** — no keys yet.

What the sample video looked like: robotic macOS voice, flat SVG circles as
artwork, synthesized chord bed. That's rigor, not quality — mocks existed to
exercise the queue, storage, props and encode path. Judge the plan, not the sample.

## The provider plan I'm about to commit to

| Capability | Choice | Why | Price I'm budgeting |
|---|---|---|---|
| Script/hooks/packaging | **OpenAI GPT** (key supplied) | already have credentials; adapter is OpenAI-compatible | ~$0.02 per video |
| Voiceover | **ElevenLabs** `/with-timestamps` | returns character-level alignment → karaoke captions with no forced-alignment pass; `voice_settings.speed` for duration control | $0.08/1k chars (~$0.08/video) |
| Visuals | **FLUX on fal** — `schnell` for candidates, `dev` for finals | cheap enough to generate 2–3 candidates per scene, then upgrade the pick | $0.003 (schnell) / $0.025 (dev) per image |
| Music | Lyria or Stable Audio — **not yet wired** | instrumental bed only | ~$0.08–0.20/video |
| Motion clips | **Higgsfield**, off by default | see below | DoP $0.125/generation; per-second models $0.07–0.25/s |

Estimated cost per 60s video: **$0.20–0.40**. At 20 videos/month, under $10.

### Why motion is off by default, and why it's even a question

Higgsfield exposes one async API across 50+ models. Their **DoP** camera-motion
model bills **per generation ($0.125)** rather than per second, so animating 11
stills costs ≈$1.40 — versus ≈$5.90 on Kling 4.0 Flash at $0.094/s. That price
gap is what turned "skip motion for MVP" into "maybe this is affordable".

The counterweights: clips are 3–30s while scenes average ~6.9s, so I have to
trim/loop/retime — and any mismatch drifts out of sync with narration. Decoding
11 video streams in Chromium will make an already-slow render much slower. And
moving backgrounds behind karaoke captions may hurt legibility.

## Known problems I haven't solved

1. **Duration overshoot.** The script is budgeted at 2.3 words/sec, but real TTS
   speaks ~1.84 wps → a 60s target produced a 76s video (~26% over). Options I see:
   (a) recalibrate the budget from measured audio, (b) use TTS `speed` to force
   the audio onto the target, (c) compose the script from measured word timings,
   (d) cut/trim scenes after voicing. I suspect (b)+(a), but I haven't proven it.
2. **Visual drift across scenes** — the risk the original spec flagged as biggest.
   11 scenes of the same topic must look like one video, not 11 stock images.
   I have no consistency strategy beyond a shared style prompt and a seed.
3. **Render time.** 13.3 min for 76s. On a mini PC, and with motion clips, this
   gets worse. I have not measured where time actually goes.
4. **Higgsfield needs a public URL** because the provider downloads the source
   frame itself. On a laptop that means a tunnel; the alternative is uploading
   frames to their storage first.
5. **The adapters are unverified.** TypeScript compiles; no HTTP request has
   been made. Higgsfield's per-model field names are my biggest guess.

## What I want from you

Answer these directly, in order, and say when the honest answer is "it depends"
or "I don't know":

1. **The provider split.** ElevenLabs at ~5× Azure's price for the same voice
   work — is cloned/expressive voice worth it for a faceless educational channel,
   or is Azure (id-ID, word-boundary events, 0.5M free chars/month) the right
   call? What would make you switch?
2. **Duration control.** Which of the four options in problem 1 is actually
   correct, and what breaks in the other three? Is controlling speech rate to
   hit a target a legitimate technique or a quality trap?
3. **Visual consistency.** Concretely: reference-image conditioning, a locked
   character/scene sheet carried across prompts, per-scene regeneration with
   the previous frame as reference, or accept drift and lean on motion + captions?
   What is the failure mode I should expect first at 11 scenes, and at 60?
4. **Motion clips.** Given the cost gap above and the sync problem, would you
   ship Ken Burns for MVP and add clips later, or is motion actually load-bearing
   for retention on short-form? If clips: how do you handle a 5s clip in a 6.9s
   scene without it looking wrong?
5. **Guardrails.** I gate spending behind script approval and use draft→final
   image tiering. What spending controls am I missing? Where would you put
   idempotency and retry limits so a retry storm can't run up a bill?
6. **Architecture smell.** One queue per capability (llm, tts, image, video,
   music, render) with per-queue concurrency, a job row mirrored in Postgres, and
   progress over SSE. Anything structurally wrong for this workload?
7. **Migration to a mini PC.** Anything in this plan that will bite when the
   laptop becomes a small always-on server — beyond the obvious (Chromium
   memory, disk growth, tunnels)?

If you think a specific provider is a bad fit for reasons I haven't listed, say
so — that's the most valuable thing you can give me. Prices are what I researched
recently; correct me if any of them are wrong.
