# Roadmap: user-defined styles, workflows and generated clips

Written 2026-12-04. This is the plan of record for the next stretch of work. The
step-by-step task queue for a single session lives in `NEXT-SESSION-HANDOFF.md`, which
points here.

Background research: `docs/research/2026-12-04-styles-and-retro-workflows.md`.

---

## 1. Goal

Let the user choose *how* a video is made, the same way they already choose the model,
voice and duration:

- **Style choices** (content type, visual style, tone, caption style, music mood) are
  optional pickers when a project is created. The app ships a starter set; the user can
  edit, duplicate, delete and add their own.
- **Workflows** are instruction texts the user writes or uploads (for example the PS1
  low-poly and PS2 character Seedance SOPs). A project may pick one; the AI writing
  steps then follow it.
- **Generated clips** become a second production pipeline, next to today's narrated
  stills, so workflows like the PS ones can produce real animated clips with dialogue.
- **The cost estimate stays accurate** for whatever the user's choices will trigger.

## 2. Ground rules (decided, do not relitigate)

1. **No workflow is hardcoded.** The PS1/PS2 texts, and anything like them, are user
   content: entered or uploaded in the app and stored in the database. They are never
   built-ins, seeds or constants in the codebase.
2. **The code offers general building blocks only:** AI writing, pictures, voice, video
   clips, render, cost estimate, and the options that steer them. Nothing in the code
   knows about PlayStation or any other specific style.
3. **Generic starter styles are allowed** (for example "Cinematic realism", "Calm and
   factual"), but as **seed data written once**, editable and deletable afterwards. The
   current `ensurePresets()` that overwrites rows from code on every start goes away.
4. **An uploaded workflow changes what the AI writes, not which paid steps exist.** Each
   workflow declares which pipeline it uses (`narrated` or `clips`).
5. **Uploaded text is plain prompt text.** It is never executed. The model's reply must
   still pass our Zod draft schemas, so a bad workflow fails a job, not a project.
6. **No new paid feature ships before the estimator covers it** (Phase 1 first).
7. **fal is the one provider for pictures and video.** OpenAI for writing, ElevenLabs
   for voice. Prices are entered in Settings, not trusted from vendor pages.

## 3. Timeline

Phases run in order; each depends on the one before. Effort is in working sessions and
is an estimate.

| Phase | What | Depends on | Effort | Status |
|---|---|---|---|---|
| UI | Jexa redesign of the web app (see below) | none | 0.5 | **done 2026-12-04** |
| 0 | Housekeeping: commit the Settings/fal work, update the handoff, calibrate the fal price | none | 0.5 | **done 2026-12-04** (fal price set to 0.003 from the usage page) |
| 1 | Cost estimator accuracy | 0 | 1–2 | **done 2026-12-04** (1.1 and 1.4 move to 4b) |
| M1 | Accounts: login per person, invites, per-user scoping, on the owner's keys | none | 2–3 | **done 2026-12-08** |
| M2 | Usage management step A (this is Phase 1b): per-job cap, per-video confirmation, monthly limits, Spend page | M1 | 1.5–2 | **done 2026-12-08** ($20 per user and $20 install) |
| M3 | Leftovers: drop current_step, stale Diagnostics list, mobile nav | none | 0.3 | **done 2026-12-08** |
| M4 | Style choices as data (this is Phase 2) | M1 | 2–3 | **done 2026-12-08** (44 starter choices; the Emoji caption style was left out) |
| M5 | User workflows (this is Phase 3) | M4 | 1–2 | **done 2026-12-08** (clips workflows can be stored but not yet attached) |
| M6 | Usage management step B | M2 | 1 | **done 2026-12-08** (the parts that can be built without reading vendor invoices; see 1b.6) |
| M7 | Spike (this is Phase 4a): PS2 look, one Indonesian dialogue line, GPT Image 2 vs FLUX, one Seedance clip (~$1.50) | M2 | 0.5 | **run 2026-12-08, $0.80 spent; waiting for the owner's verdict** |
| M8 | Generated-clips pipeline (this is Phase 4b) | M5, M7 | 3–5 | **built 2026-12-08, tested on mock providers; no real clip made through the app yet** |

Execution order is M0 to M7, then a stop. M0 records the decisions. The old phase names
(1b, 2, 3, 4a, 4b) are kept in the headings below for their detailed tasks.

**Decisions of 2026-12-08:** real accounts on the owner's keys; monthly limit $20 per user
and $20 for the whole install; keep the Jexa branding; the fal live balance is optional
(`FAL_BILLING_KEY`); the spike uses the PS2 look and a Bahasa Indonesia line.

---

## Phase UI: Jexa redesign (done 2026-12-04)

Source: `docs/design/one-shot-ai-jexa-redesign.dc.html` (a Claude Design export; it needs
`docs/design/support.js` to open in a browser, and that script is only archived, never run
by the app). The design covers the seven screens the app already had, so it was applied
through the shared tokens instead of rewriting each page.

- [x] **UI.1 Tokens.** `apps/web/src/styles.css` is now the light Jexa palette (blue
      `#005596`), IBM Plex Sans/Mono, 8px radius, 13px body text. All colours come from
      tokens, including new `warning`, `success-soft` and `primary-soft`.
- [x] **UI.2 Primitives.** Button, Card (header on its own divider row), fields, badges
      and progress restyled; hard-coded amber/emerald/sky classes replaced by tokens.
- [x] **UI.3 Shell.** 232px sidebar, 48px top bar with breadcrumb, page search
      (Ctrl/Cmd+K) and help link, compact page headers.
- [x] **UI.4 Screens.** Split sign-in, Projects list with filter and step bar, New project
      (two columns, sticky summary), the project workspace and stepper, Settings,
      Preview, Diagnostics.
- [x] **UI.5 Verified** with typecheck, build and screenshots of every screen in Edge at
      1440 and 820 px wide.

Not taken from the design, on purpose:

- **EN/ID language switch.** The app has no translations, so the control would do nothing.
- **Dark theme.** The design is light only; the old dark/orange theme is gone.

Fixed afterwards: the Projects list showed "step 1 of 11" for a finished project because it read the stored `currentStep` counter, which the media steps never advance. The list now gets `progress` from the server, computed with `computeProjectProgress` like the workspace stepper; `currentStep` is now unused by the UI and can be dropped in a later cleanup.

Open points: the design carries the JEXA logo and "© PT Jexa Progresi Teknologi" (the
handoff says not to tie the product to any company), the mobile layout still has no
navigation below 768px (as before), and the Diagnostics "Not built yet" list is stale
because steps 7–11 are built.

## Phase 0: Housekeeping (done 2026-12-04)

- [x] **0.1** Commit the 40 uncommitted files in logical pieces, in the agreed commit
      format (`type(scope): subject` plus a bullet body). *Needs the user's go-ahead.*
- [x] **0.2** Mark handoff Tasks 3 and 4 as done: fal pictures, real ElevenLabs voice,
      music and a full MP4 were verified end to end (about $0.14 recorded for a 15s
      video).
- [x] **0.3** Calibrate the fal picture price: compare the fal balance drop from that
      test with the recorded $0.0926; set `0.003` per megapixel if fal does not round up.

## Phase 1: Cost estimator accuracy (done 2026-12-04, except what moves to Phase 4b)

Before: `apps/server/src/data/costEstimate.ts` added the full voice and picture cost on
top of money already spent, so it **double-counted** once media existed. It also had
one number, no budget verdict, and no way to check prices against a provider.

Measured on the real ledger (`paid_requests`, 52 paid calls): pictures were recorded at
99% of their estimate, voice at exactly 100%, and writing at 13% because its estimate
is a ceiling reserved for the longest possible reply. The ledger's "recorded" cost is
units × the price entered in Settings, not an invoice, so only a comparison with the
provider's own usage page can catch a wrong price.

- [x] **1.1 Price per billing unit.** Existing providers already price by their real unit
      (megapixel, credit, token). **Moved to 4b:** per-image (GPT Image 2) and per-second
      (Seedance) prices, because no provider uses those units yet.
- [x] **1.2 Estimate what is still to buy.** `estimateProduction()` prices only scenes
      without real voice or a real picture (placeholders do not count), and the music
      bed if none is chosen. Review and packaging writing (a fraction of a cent) and
      optional motion clips are not included. The workflow-instructions length goes in
      with Phase 3.
- [x] **1.3 Two numbers.** Expected, and worst case (every voice line and picture bought
      once more), each with a within-budget verdict, shown on the Review step and at
      `GET /api/projects/:id/cost-estimate`. **Changed from the plan:** it warns instead
      of blocking, because the spend guard already refuses any single purchase that
      would cross the budget, and blocking on the worst case would stop videos that fit.
- [ ] **1.4 Budget per pipeline.** Moved to 4b: it only matters once clip videos exist.
- [x] **1.5 Drift tracking.** Settings → Cost accuracy lists estimated vs recorded per
      provider and model from the ledger (`GET /api/settings/cost-accuracy`). The
      estimate rules are covered by checks in `media:selftest`.
- [x] **1.6 Calibration.** In the same card, type what the provider's usage page shows for
      a model; the app says how far off the price is and which Settings price to scale.
      It does not change prices by itself.

**fal calibrated (2026-12-04, Phase 0.3):** fal's usage page showed `fal-ai/flux/schnell`
at 18.00 megapixels × $0.003 = $0.054 for the 9 test pictures, against $0.0926 recorded at
the old $0.005 price. So fal does **not** round up, and it bills 2.00 MP per 1072×1920
picture (the app counts the real 2.06 MP, so it records about 3% more than fal, which is
the safe side). The saved draft price is now 0.003. The final-tier price (0.025 for
`flux/dev`) is still unverified.

**Still open from this phase:** run the same check for ElevenLabs (and OpenAI) against
their usage pages.

## Phase 1b: Usage management (step A done 2026-12-08)

Full findings, numbers and sources: **`docs/usage-management.md`**. In short: the $0.50
per-video budget also blocks a user who is redoing work on purpose, so it is replaced by
limits that stop bugs without stopping people, plus a Spend page.

- [x] **1b.1 Per-job cap.** Each job is stored with its quote (`jobs.quote_usd`) and may
      spend at most the quote × 1.25 + $0.01. Stops runaway loops; a deliberate click gets a
      fresh quote. A refusal fails the job at once instead of being retried three times.
- [x] **1b.2 Per-video alert.** A click that would take a video past the alert amount
      ($0.50 default) is answered 409 `confirm` and the app asks once, with "do not ask
      again for this video". Nothing is refused, and clicks under $0.02 never ask.
- [x] **1b.3 Monthly hard limit.** $20 per person (the owner can set one per person on the
      Users page) and $20 for the whole install, counted from the ledger by date so deleting
      a project never gives money back. Held under one lock, so simultaneous clicks cannot
      pass it. **Not built:** the 80% warning, which belongs with the alerts in step B.
- [x] **1b.4 Prices on paid buttons**, and the confirmation dialog.
- [x] **1b.5 Spend page (step A).** This month against the limit, spend by provider, biggest
      projects, about how many videos are left, and for the owner the live ElevenLabs quota
      and the fal balance. The fal balance appears once `FAL_BILLING_KEY` is set.
- [x] **1b.6 Step B (partly).**
      **Built:** a pre-flight check (the confirm question also fires when ElevenLabs has fewer
      characters left than a voice job needs, or the fal balance is below a picture job's
      price, and "do not ask again" never silences it); Spend page warnings when a provider
      account cannot cover a typical video of yours; a cost history per project on its
      overview (one line per job, from the ledger); and an Apply button in Cost accuracy that
      scales the price in Settings by the factor you found (only for the model currently set,
      and only costs recorded from then on use it).
      **Not built:** an automatic comparison with each vendor (no read-only usage endpoint is
      wired in, so the provider total is still typed in), savings hints at the moment of
      spending, and alerts for 80% of the monthly limit or an approaching quota reset.
- [x] **1b.7 Tests.** `spend:selftest` rewritten (65 checks): quote cap, monthly limits per
      person and install under concurrency, saved limits, the alert never refusing, the route
      answers (409 confirm, 409 monthly_limit, quote stored on the job), and that the quote
      matches the estimate. It also now removes its own fake usage rows, which used to stay in
      the real ledger ($24.92 of them had made the owner look over the monthly limit).

Still needs the owner: a fal Billing-preset key (`FAL_BILLING_KEY`) for the live fal balance.
See section 6 of `docs/usage-management.md`.

## Phase 2: Style choices as data

Today one hardcoded preset (`packages/shared/src/presets.ts`) fuses colours, picture
style, caption style, tone and music mood. The tools we studied keep these as separate
menus that the user mixes, and so will we.

- [x] **2.1 Schema.** A `style_options` table: `kind` (`content_type`, `visual_style`,
      `tone`, `caption_style`, `music_mood`), `name`, `description`, `payload` (the prompt
      sentence or theme JSON for that kind), `isSeed`, `archivedAt`. Projects store the
      chosen id per kind, all nullable. Existing `presets`/`presetId` are migrated.
- [x] **2.2 Seed once.** The starter set (section 4) is written on first run only.
      `STYLE_PRESETS` and the overwrite-on-start seeding are removed.
- [x] **2.3 Styles page** (`/styles`, in the Studio nav). A list per kind; add, edit, duplicate, delete.
- [x] **2.4 New-project screen.** Optional pickers next to duration and format, with
      "default" meaning the current behaviour.
- [x] **2.5 Wiring.** `prompts.ts` reads the chosen content type, tone and visual style.
      The renderer reads the caption style. New caption renderers: bold keyword, pop,
      minimal, off (karaoke and plain exist). Emoji is left out because it needs per-word
      emoji data the pipeline does not produce.

**Decided in discussion: one screen for every content type.** There is no separate screen
per type, because that would mean hardcoding each type. A content type is a *record* that a
generic screen reads:

- **Beats:** the ordered parts of the video with a rough share of the time (for example
  Setup 20% · Escalation 50% · Twist 30%). They replace the hardcoded
  `FORMAT_SPECS[...].structure` strings, which today are set by duration, and feed the
  writing prompt.
- **Extra inputs:** fields the type needs on the new-project form (for example "number of
  items" for a countdown, "source story" for a story). The form renders whatever the type
  declares.
- **Steps and review criteria:** whether the hook step runs and which scores apply (a
  sleep video has no hook and no CTA score; today the review always scores hook, pacing,
  clarity, CTA and loopability).
- **Output stays the same scene list**, each scene tagged with its beat, so the editor can
  show "Twist" or "Step 3" instead of "Scene 5".

A user-defined content type is therefore a small form (name, beats, optional inputs), while
a workflow (Phase 3) stays plain text. Open: whether a content type could also be free
text only.

**Done when:** a project can be created with any mix of choices, every choice visibly
changes the output, and deleting a seed style does not bring it back on restart.

## Phase 3: User workflows

- [x] **3.1 Schema.** A `workflows` table: `name`, `description`, `instructions`,
      `pipeline` (`narrated` | `clips`), `inputs` (which of dialogue, character image,
      product image, voice sample to ask for), `locks` (for example captions off,
      max clip seconds, resolution), timestamps. Size cap with a warning when long.
- [x] **3.2 Workflows page** (`/workflows`, in the Studio nav). Paste text or upload `.md`/`.txt`. A leading
      `name:`/`description:` header fills those fields. Shows the token length and what
      it adds to each writing call's cost.
- [x] **3.3 Project picks a workflow** (optional), on the new-project form and from the
      project overview. The inputs a workflow declares are stored but not asked for yet:
      that comes with the clips pipeline (4b), because the narrated pipeline has no use
      for a character picture or a voice sample.
- [x] **3.4 Writing steps use it.** The workflow text becomes the system instructions;
      the code appends only the output contract (JSON schema). Output is validated as
      today.

**Built (M5).** The text goes ahead of every writing task's own instructions, and the
task's output rules stay last, so replies are still checked. Because the price estimate
and the job quote both count the instruction length, a long method is priced in. A
clips workflow can be saved now, but a project cannot follow it until 4b. The workflow
text is never sent to the browser as part of a project, only on the Workflows page.

**Done when:** the user uploads a workflow through the UI and a narrated project follows
it. Clip workflows (like the PS ones) run end to end after Phase 4b.

## Phase 4a: Spike (needs the user's go-ahead, ~$1.50)

- [ ] **4a.1** One picture prompt through FLUX dev, GPT Image 2 medium and GPT Image 2
      high on fal (~$0.25). The user judges.
- [ ] **4a.2** One 5s, 480p Seedance clip on fal: a character reference picture, one
      ElevenLabs line passed as the voice reference (~$0.70–1.00).
- [ ] **4a.3** Check against the fal balance: real price, lip-sync quality in Bahasa
      Indonesia, character match.

**Decides:** which picture model the character reference uses, whether Seedance 2.0 or
2.5, which tier, and whether 4b goes ahead.

**Run on 2026-12-08** (`apps/server/src/scripts/spike-4a.ts`; the inputs and outputs are in the
gitignored `.spike/`, nothing about the method is in the repo). Every call went through
`paidCall`, so it is in the ledger under the project "Spike 4a". Recorded: FLUX dev $0.039,
GPT Image 2 medium $0.042, GPT Image 2 high $0.165, one ElevenLabs line $0.011, one Seedance 2.0
fast clip (5 s, 480p) **$0.567** (fal dashboard), total **$0.80**. fal bills Seedance in tokens:
width x height x seconds x 24 / 1024 tokens at $0.0112 per 1,000. That formula reproduces the
billed $0.567146 to four decimals, so use it for Seedance quotes (the output is 496x864, 121
frames at 24 fps for "480p 9:16", not 480x854). The clip has an AAC audio track.
**The three spike projects are kept in the app** as finished clips projects (Spike 4a, Spike 4a -
FIWB comeback test, Spike 4a - PS2 Fuck it we ball), so the process can be read later: each has its
words, prompt, workflow, reference picture(s), voice line and clip, a process note on the overview,
one cost-history line per paid call, and every tested variant as a version of the clip (the first
project keeps nine, plus the two pictures it compared). The PS2 SOP was added to Workflows as an
ordinary clips workflow. They were filled by a one-off script that is not in the repo, because it
embeds personal test material; the raw files are still in `.spike/`.

**Owner's verdict so far:** the voice Seedance generates itself does not sound natural in
Indonesian; the ElevenLabs voice does. Swapping the ElevenLabs line into the clip as it is
leaves the lips out of sync, because Seedance spreads the line over 5 s in three chunks with
long pauses (speech at 0.26-1.19, 1.98-2.64 and 3.40-5.04 s) while the ElevenLabs line is 3.5 s.

**Voice follow-up (2026-12-08, $0.276, all in the ledger):** the same clip, three ways. D:
`fal-ai/latentsync` ($0.20 flat) redraws the mouth to the ElevenLabs line. E:
`fal-ai/sync-lipsync` 1.9 ($0.7 per minute) does the same. C: the ElevenLabs voice changer
(`eleven_multilingual_sts_v2`, billed 1,000 characters per minute of audio, about $0.017) on
Seedance's own audio, which keeps Seedance's timing and pauses. Files `test-C…`, `test-D…`,
`test-E…` in `.spike/out`. latentsync trimmed its output to 4.48 s. Both lip-sync models take
`video_url` and `audio_url` and return `video`. Kling lipsync was not tried: it needs at least
720 px video.

**Owner's verdict on the voice follow-up:** C (voice changer) looks the most natural because
Seedance's own lip timing is kept, and it is the cheapest, but the sound still felt robotic.
The voice changer keeps Seedance's delivery, so a stop-start performance stays stop-start.
One cause was ours: the audio fed to it was a 16 kHz mono extract, and the prompt asked for
"deliberate pauses". **Round 1** reran it on the clip's own 44.1 kHz audio with background
noise removal: `test-F` (same voice), `test-G` (stability 0.3), `test-H` (a library voice),
$0.05 in all. **English test:** the brand speaks English, and the robotic voice was Seedance
speaking Indonesian, so a second test used a new picture, an English line and a 10 s clip
(`SPIKE_NAME=brand`, its own project in the ledger): picture $0.042, reference line $0.022,
Seedance 10 s $1.130, voice changer $0.033. Seedance's English speech came back as five
phrases with 0.2-0.6 s gaps and one long beat before the last phrase, a far more natural
pattern than the Indonesian clip's three chunks with 0.8 s gaps. The voice changer is
billed about 1,000 characters per minute of audio, which matched the estimate.

**Correction:** the English black-and-white clip was a misreading of "same concept, new visual". The
intended test is the same PS2 concept with a new character. It was redone (`SPIKE_NAME=ps2`): a new
PS2 street-court character, an Indonesian line ending on the English brand phrase, 10 s, three
camera angles; picture $0.042, voices $0.045, Seedance $1.130, voice changer about $0.03. The first
reference line (5 s) was too short for 10 s, so it was lengthened to about 9 s so Seedance would not
stretch it with long gaps. A line should be sized to its clip: about 2.5 to 3.2 words per second.

**Still to judge by the owner, because it needs eyes and ears:** the picture model, the PS2 look
(the clip's room looks softer and more modern than a PS2 game), lip-sync in Indonesian, and
whether the voice matches the ElevenLabs line.

**Facts checked against fal's own pages before spending (for 4b):**

- `openai/gpt-image-2`: `prompt`, `image_size` (a preset, or `{width,height}` as multiples of
  16), `quality` (`auto|low|medium|high`, default `high`), `num_images`, `output_format`;
  result `images[].url`. fal's table at 1024x1536 is $0.005 low, $0.042 medium, $0.165 high.
  Its `/edit` endpoint exists but its inputs were not read.
- `bytedance/seedance-2.0/fast/reference-to-video`: `prompt`, `image_urls` (up to 9, referred to
  as `@Image1`), `audio_urls` (mp3 or wav, up to 3, 15 s combined, referred to as `@Audio1`; the
  page calls it reference audio to "guide" the video, not a voice clone), `video_urls`,
  `resolution` (`480p|720p`), `duration` (`auto` or 4 to 15), `aspect_ratio`, `generate_audio`
  (same price with or without audio); result `video.url` and `seed`. Priced at $0.2419 per second
  at 720p, and x0.6 when video inputs are used.
- **Uploads:** fal documents no plain REST upload. `fal.storage.upload` in `@fal-ai/client`
  works (checked for free: image and audio came back byte for byte from a public
  `v3b.fal.media` URL), and base64 data URIs are documented for some fields. The server now
  depends on `@fal-ai/client`.

## Phase 4b: Generated-clips pipeline

- [x] **4b.1 Project steps for `clips`.** Steps are now data per pipeline
      (`packages/shared/src/steps.ts`): Topic + dialogue, Clip plan, References, Voice line,
      Clips, Music (optional), Preview + export. The project page, stepper and progress rules
      read the project's own list, so it is the same screen as a narrated project. A clips
      project is made by choosing a clips workflow on the new-project form, which then asks
      for the exact words instead of a duration. The clip plan is a new writing task
      (`clip_plan`) that splits the words and writes a prompt per clip; the server refuses a
      plan that changes a single word.
- [x] **4b.2 Clip provider.** `providers/fal-video.ts` (Seedance through fal's queue,
      `providers/fal-queue.ts`, `BilledFailureError` once fal has the request), priced by the
      verified token formula, with a free mock that returns a tiny placeholder clip. Settings
      has a Generated clips card. **Not built:** a separate final tier (the non-fast price is
      not published), and the last-frame option for chaining clips.
- [x] **4b.3 Reference pictures.** A new asset kind (project level, each with a role):
      generated with GPT Image 2 or uploaded (PNG, JPEG, WebP, up to 8 MB). **Deviation from the
      plan:** the picture models were not added to `fal.ts`; reference generation lives with the
      clip provider instead, so the narrated picture path was not touched. `/edit` was not used.
- [x] **4b.4 Renderer.** A clip with its own speech plays unmuted, the voice line is not added
      as narration, the scene lasts as long as its clip, and captions are off unless the
      workflow fixes a style (the voice line's word timings do not match what Seedance says).
- [x] **4b.5 Manual mode.** Every clip has a Copy prompt button that copies the full prompt
      (reference legend, prompt, exact words).
- [x] **4b.6 Handoff update.** The old motion decisions in `docs/NEXT-SESSION-HANDOFF.md`
      are marked superseded.

**Built into the clips steps from the spike:** the voice line is sized to its clip (about 3
words per second in Indonesian, 2.5 in English, clip = voice + about a second), each clip shows
whether its line fits (a line filling 75% to 97% of the clip is good), and "Set the clip to N s"
fixes it in one click. The voice changer from the spike is not part of the pipeline, because
the owner chose Seedance's own audio.

**Tested** with `pnpm clips:selftest` (42 checks: sizing, dialogue kept, legend, price formula,
plan, references, clips, props, quote, estimate, progress) and a browser pass of a whole clips
project on a scratch database with every provider on mock, ending in a rendered 1080x1920 MP4
that carries the clip's audio. Found and fixed on the way: references were numbered in a
different order on screen than in the prompt, and the project page showed stale data after a
job finished while another step was open.

**Done when:** a user-uploaded clip workflow produces a stitched MP4 with dialogue, and
its recorded cost matches the estimate shown before generation. The first half is shown on
mock providers; the second needs one real clip made through the app, which has not been done.

---

## 4. Starter set (seed data, editable)

From the research file. Names are generic on purpose: no brand or creator names
(Minecraft, Lego, Pixar, GTA, "Hormozi", "Beast"), because of trademark risk and
because some image models refuse them. Users can add those themselves.

| Kind | Starter options |
|---|---|
| Content type | Explainer / facts · First-person story · Horror / creepy story · Dark history / true crime · Motivation / stoic · Money tips · Top-N countdown · Tutorial / how-to · Kids' story · Sleep / meditation |
| Visual style | Cinematic realism · Documentary photo · Anime · 3D cartoon · Claymation · Fantasy painting · Neon / cyberpunk · Dark and eerie · Historical painting · Comic / flat illustration |
| Tone | Calm and factual · Energetic hype · Suspenseful · Inspirational · Warm storyteller · Authoritative documentary · Humorous · Soothing |
| Caption style | Karaoke · Bold keyword · Pop · Minimal · Emoji · Off |
| Music mood | Ambient · Lo-fi · Synth · Cinematic / epic · Dark suspense · Upbeat · Inspirational piano · Soft sleep · None |

The three current presets (Clean dark, Warm editorial, Neon tech) are migrated into
these rows, so existing projects keep their look.

**Built (M4).** The old `presets` table and `projects.preset_id` are kept only so the
carry-over could run once; drop them in a later migration. One look changed slightly:
Neon tech captions were 0.05 of the frame height and are now 0.048, the shared default.
The Styles page has one tab per kind, with a preview on every card: looks and captions are one
frame of the real composition, and each visual style also has a sample picture (the same
neutral scene drawn in that style, made once through the picture settings, about $0.006 each at
the draft price, and made again per style). Caption cards sit over one of those pictures. A
sample picture is a paid job that belongs to no project, so it is quoted and asks before it
spends. The step 7 panel edits all five choices of a project. A content type with `skipHook`
marks step 3 as skipped. Choices made by the owner are shared with everyone; a
member's are private to them.

## 5. Open questions and risks

- **Lip-sync in Bahasa Indonesia** is unverified (Phase 4a).
- **Character consistency across clips:** Seedance has no memory between clips. The
  reference picture, the same voice and the last-frame hand-off should help; how much
  is unknown.
- **Seedance prices:** fal's pages disagree on some figures (per-second vs token-based,
  1080p rates). Prices stay editable until a balance check confirms them.
- **GPT Image 2 "best for retro"** is a claim from the user's source, not verified.
- **Music provider** is still undecided (Lyria or Stable Audio); the bed is a placeholder.
- **fal key restriction:** restrict the key to the models in use once Phase 4 settles.
- **Branding (decided 2026-12-08: keep).** The JEXA logo and "© PT Jexa Progresi
  Teknologi" in `app-shell.tsx` and `login.tsx` (logos in `apps/web/public/brand/`) stay.
- **Other users (decided 2026-12-08: accounts on the owner's keys).** Milestone M1 adds a
  user table, email and password login, invites, and per-user scoping of every query.
  Everyone spends the owner's API keys, with a $20 monthly limit per user and $20 for
  the install. Per-user keys and billing are not planned.
- **Calibration still to do:** ElevenLabs and OpenAI against their usage pages (fal done).
  The fal final-tier price (0.025 for `flux/dev`) is unverified.
- **Stale counter:** `projects.current_step` is still written but no longer read by the
  UI; it can be dropped in a cleanup.
- **Diagnostics page** still lists steps 7–11 as "Not built yet" although they are built.
- **Mobile layout** has no navigation below 768px wide (the sidebar is hidden).

---

## v0.2.0: an editor that works with the AI (branch `v0.2`)

Plan of record: **`docs/V0.2-PLAN.md`** (phases 0 to 7, verification and risks). It adds script
versions that never delete paid media, a saved edit layer, a timeline screen, real music and
uploads, and editing by typing. The branch runs from `../one-shot-ai-v0.2` on its own database
(`content_generator_v02`, copied from the live one), storage folder and ports (API 8788, web 5174),
so the live app on `main` is untouched until the release in Phase 7.

| Phase | What | Status |
|---|---|---|
| 0 | Branch, own database and storage, `main` pushed and tagged `v0.1.0` | **done** |
| 1 | Export fixes: scene counter, ducking, loudness, export choices, export history | **done 2026-12-10** |
| 2 | Script versions that protect paid media | **done 2026-12-10** (migration 0011; `pnpm versions:selftest`) |
| 3 | Edit data and one resolver for preview and MP4 | **done 2026-12-10** (`pnpm editor:selftest`) |
| 4 | Timeline screen | **done 2026-12-10** (`scripts/browser/editor.cjs`; adding a scene and remaking media from the editor are left for later) |
| 5 | Music, uploads, clip captions | todo |
| 6 | Edit by typing | todo |
| 7 | Release | todo |
