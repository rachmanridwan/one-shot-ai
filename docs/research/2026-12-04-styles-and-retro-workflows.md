# Research: style presets and retro (PS1/PS2) AI video workflows

Collected 2026-12-04. Feeds `docs/ROADMAP.md`. Evidence quality is noted per section:
most sources are vendor pages and marketing blogs, and **no source publishes usage data**,
so nothing here proves what is "most used".

## 1. How the leading tools organise presets

Finding that shaped the plan: tools keep **separate menus** the user mixes, rather than
one preset that bundles everything.

- **Revid** visual style presets (from its page's tool links): `ULTRA_REALISM`, `MOVIE`,
  `MINECRAFT`, `LEGO`, `CLAYMATION`, `NINTENDO`, `FANTASY`, `ZACK_D_3D`, `ANIME_SR`,
  `REALISM`. Video types are a separate list (prompt to video, music video, faceless,
  audio to video…). https://www.revid.ai
- **Faceless.video** showcase styles (from image file names, not official labels):
  Cyberpunk, Fantasy, Creepy, Historical figures, Animated explainer, Hustle, GTA,
  Minecraft, Ancient Rome. https://faceless.video
- **AutoShorts.ai** says "Select from our preset list or create a custom prompt" but does
  not list them publicly. https://autoshorts.ai
- **Submagic** caption themes, mostly named after creators: Hormozi 1–5, Beast, Sara,
  Daniel and others; categories Premium, New, Speakers, Emoji, Trend, Custom.
  https://care.submagic.co/en/article/what-are-themes-and-themes-categories-1pv8wvz/
- **Captions.ai** caption controls: text/emphasis/active-word colours, AI emphasis,
  emojis, words per line, auto movement. https://captions.ai/help/docs/captions/styles
- **ElevenLabs** voice library use cases: Narration, Advertisement, Characters,
  Conversational, Social media; lists such as "Popular TikTok voices", "Announcers",
  "Epic", "Relaxing and meditative". https://elevenlabs.io/voice-library
- **Leonardo** preset styles in its API docs: 3D Render, Bokeh, Cinematic, Cinematic
  Concept, Stock Photo, Vibrant. https://docs.leonardo.ai/docs/commonly-used-api-values

## 2. Content types that recur in 2026 guides

Directional only (SEO and vendor blogs): explainers and facts, AI/tech tutorials,
personal finance, first-person (Reddit-style) stories, horror narration, dark history
and true crime, stoic/motivation, top-N countdowns, kids' stories, sleep/meditation,
documentary explainers.

- https://www.opus.pro/blog/faceless-youtube-niches-2026
- https://fliki.ai/blog/best-faceless-youtube-niches
- https://kineclip.com/blog/short-form-video-trends-2026/
- https://fluxnote.io/guides/youtube-shorts-trending-formats-2026

## 3. PS1/PS2-style AI video

**General guides** (blogs, unverified):

- Order of work in both guides: still in the style → light animation → deliberate
  degrading → crunchy audio. Low quality is the point: it hides AI artefacts.
- https://www.jamescannella.com/articles/how-to-use-ai-to-create-ps1-style-retro-videos-without-the-ai-slop
- https://www.atlascloud.ai/blog/tips/turn-photo-into-ps2-filter-character-video

**The user's own SOPs** (PS2 character SOP for Seedance 2.5, PS1 low-poly skill for
Seedance 2.0) are user content and are **not stored in the repo** (see the roadmap's
ground rules). What they established for the design:

- The video model makes the retro look directly from the prompt; no post-filter.
- Each prompt must restate the style, because Seedance has no memory between clips.
- Clips are at most 15s on Seedance 2.0 (30s on 2.5); dialogue is used word for word.
- Reference images and audio have stated roles (character, clothing, prop, voice).

**Creators the user pointed to:** Ori Silver (YouTube), Luca Maxim, @santeluca (TikTok),
@jq.uncensored (Instagram). No transcripts or workflow text could be read: TikTok and
Instagram returned only loading placeholders or login walls, and no published Luca
Maxim tutorial was found.

## 4. fal model availability and prices (from fal's pages, 2026-12-04)

Prices must be confirmed against the fal balance before they are trusted; fal's own
pages disagree in places.

| Model | Endpoint | Price as stated |
|---|---|---|
| FLUX schnell | `fal-ai/flux/schnell` | $0.003 per megapixel |
| FLUX dev | `fal-ai/flux/dev` | $0.025 per megapixel |
| GPT Image 2 | `openai/gpt-image-2`, `/edit` | ~$0.006 (low) to $0.211 (high) at 1024²; ~$0.158 high at 1920×1080 |
| Seedance 2.0 fast | `bytedance/seedance-2.0/fast/{text,image,reference}-to-video` | $0.2419/s at 720p; ×0.6 with video inputs |
| Seedance 2.0 standard | `bytedance/seedance-2.0/{…}` | ~$0.30/s at 720p |
| Seedance 2.5 flash | `bytedance/seedance-2.5/flash/{…}` | ~$0.13/s at 480p, ~$0.30/s at 720p |
| Seedance 2.5 standard | `bytedance/seedance-2.5/us/{…}` | $0.2205 (480p), $0.473 (720p), $1.164 (1080p), $1.84 (4K) per second |

Seedance 2.0 reference-to-video on fal: up to 9 images, 3 videos, 3 audio files (audio
≤15s combined, needs at least one image or video); 4–15s; 480p or 720p;
`generate_audio` on by default with lip-synced speech; `return_last_frame` output.
Seedance 2.5: 4–30s, up to 4K, more references.

- https://fal.ai/models/bytedance/seedance-2.0/fast/reference-to-video
- https://github.com/fal-ai/seedance-2.0-api
- https://fal.ai/seedance-2.5
- https://fal.ai/models/openai/gpt-image-2
- https://fal.ai/gpt-image-2
