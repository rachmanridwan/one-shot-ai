import type { StyleKind, StylePayloads } from "@cg/shared";

/**
 * Starter style choices.
 *
 * Written to the database ONCE, on the first start (see `ensureStyleOptions`), as
 * ordinary rows that anyone can edit, copy or archive. They are never rewritten from
 * here afterwards, so editing or archiving one sticks. Only generic styles belong in
 * this file: anything specific to one person's workflow is theirs to add in the app.
 */

export interface SeedOption<K extends StyleKind = StyleKind> {
  kind: K;
  name: string;
  description: string;
  payload: StylePayloads[K];
}

const seed = <K extends StyleKind>(
  kind: K,
  name: string,
  description: string,
  payload: StylePayloads[K],
): SeedOption<K> => ({ kind, name, description, payload });

const DEFAULT_CRITERIA = ["hook", "pacing", "clarity", "cta", "loopability"];

const contentTypes: SeedOption[] = [
  seed("content_type", "Explainer / facts", "Teach one thing clearly. The default shape for most videos.", {
    beats: [
      { name: "Hook", share: 15, guidance: "Open with the surprising claim or the question the video answers" },
      { name: "Key points", share: 60, guidance: "Two or three points, one idea per scene, each with a concrete example" },
      { name: "Takeaway", share: 25, guidance: "What to remember or do next, ending on a call to action" },
    ],
    inputs: [],
    skipHook: false,
    reviewCriteria: DEFAULT_CRITERIA,
  }),
  seed("content_type", "First-person story", "A story told as if it happened to the narrator.", {
    beats: [
      { name: "Setup", share: 20, guidance: "Who, where, and what normal looks like" },
      { name: "Escalation", share: 50, guidance: "Things get worse or stranger, one clear step at a time" },
      { name: "Twist", share: 30, guidance: "The turn or the ending, saved for the last lines" },
    ],
    inputs: [{ key: "premise", label: "The story or situation to tell", kind: "longtext", required: false }],
    skipHook: false,
    reviewCriteria: ["hook", "pacing", "clarity", "payoff", "loopability"],
  }),
  seed("content_type", "Horror / creepy story", "Slow dread that ends on a reveal.", {
    beats: [
      { name: "Calm opening", share: 20, guidance: "An ordinary place and moment that feels safe" },
      { name: "Something is wrong", share: 45, guidance: "Small details that do not add up, getting closer each scene" },
      { name: "Reveal", share: 35, guidance: "What it was, or the moment it cannot be unseen" },
    ],
    inputs: [],
    skipHook: false,
    reviewCriteria: ["hook", "pacing", "clarity", "atmosphere", "loopability"],
  }),
  seed("content_type", "Dark history / true crime", "A real event told in order, ending on what is known.", {
    beats: [
      { name: "Mystery", share: 15, guidance: "Pose the question the video answers" },
      { name: "Timeline", share: 55, guidance: "What happened, in order, with people and dates" },
      { name: "What we know", share: 30, guidance: "The outcome or the open question, stated plainly" },
    ],
    inputs: [{ key: "subject", label: "Person, event or case", kind: "text", required: false }],
    skipHook: false,
    reviewCriteria: ["hook", "pacing", "clarity", "tension", "cta"],
  }),
  seed("content_type", "Motivation / stoic", "One hard truth, one lesson, one challenge.", {
    beats: [
      { name: "Provocation", share: 15, guidance: "A line that challenges the viewer" },
      { name: "Lesson", share: 55, guidance: "The idea and one example that proves it" },
      { name: "Challenge", share: 30, guidance: "What to do today, said directly" },
    ],
    inputs: [],
    skipHook: false,
    reviewCriteria: DEFAULT_CRITERIA,
  }),
  seed("content_type", "Money tips", "A money problem and the practical fix.", {
    beats: [
      { name: "Problem", share: 20, guidance: "The costly mistake or pain point" },
      { name: "Tip", share: 55, guidance: "The fix, in concrete steps with real numbers" },
      { name: "Payoff", share: 25, guidance: "What it saves or earns, and a call to action" },
    ],
    inputs: [{ key: "audience", label: "Who it is for", kind: "text", required: false }],
    skipHook: false,
    reviewCriteria: DEFAULT_CRITERIA,
  }),
  seed("content_type", "Top-N countdown", "A numbered list, best last.", {
    beats: [
      { name: "Teaser", share: 10, guidance: "Promise the list and hint at the best one" },
      { name: "Countdown", share: 80, guidance: "Number each item aloud, one per scene, building toward the best" },
      { name: "Best pick", share: 10, guidance: "The top item and a call to action" },
    ],
    inputs: [{ key: "itemCount", label: "How many items", kind: "number", required: false }],
    skipHook: false,
    reviewCriteria: DEFAULT_CRITERIA,
  }),
  seed("content_type", "Tutorial / how-to", "Show the result, then the steps.", {
    beats: [
      { name: "Outcome", share: 15, guidance: "Show the finished result first" },
      { name: "Steps", share: 70, guidance: "One action per scene, in order" },
      { name: "Result", share: 15, guidance: "Show it working and say what to do next" },
    ],
    inputs: [{ key: "tool", label: "Tool or topic being taught", kind: "text", required: false }],
    skipHook: false,
    reviewCriteria: DEFAULT_CRITERIA,
  }),
  seed("content_type", "Kids' story", "A gentle story with a small problem and a kind ending.", {
    beats: [
      { name: "Meet the hero", share: 20, guidance: "A friendly character and their world" },
      { name: "The problem", share: 40, guidance: "A small, solvable trouble" },
      { name: "Resolution and moral", share: 40, guidance: "How it is solved, and what the hero learned" },
    ],
    inputs: [],
    skipHook: true,
    reviewCriteria: ["pacing", "clarity", "warmth"],
  }),
  seed("content_type", "Sleep / meditation", "Slow, calming narration with no hook and no call to action.", {
    beats: [
      { name: "Settle in", share: 25, guidance: "Slow the breathing and relax the body" },
      { name: "Slow narrative", share: 60, guidance: "Gentle imagery, long soft sentences, nothing surprising" },
      { name: "Drift off", share: 15, guidance: "Fade toward silence" },
    ],
    inputs: [],
    skipHook: true,
    reviewCriteria: ["pacing", "clarity", "calm"],
  }),
];

const visual = (
  name: string,
  description: string,
  imageStyle: string,
  background: string,
  foreground: string,
  accent: string,
): SeedOption => seed("visual_style", name, description, { imageStyle, theme: { fontFamily: "Inter", background, foreground, accent } });

const visualStyles: SeedOption[] = [
  visual("Clean dark", "Near-black, high contrast, one warm accent. The default.",
    "cinematic photography, moody low-key lighting, near-black background with a single warm orange accent light, shallow depth of field, high contrast, no text, no watermark",
    "#0b0b0f", "#f4f4f6", "#ff5a1f"),
  visual("Warm editorial", "Off-white type on deep umber. Reads like a magazine, not an app.",
    "editorial documentary photography, warm natural light, muted earthy palette of umber and cream, soft film grain, candid composition, no text, no watermark",
    "#14100c", "#f7efe3", "#e8a33d"),
  visual("Neon tech", "Cold blue-black with a cyan accent. Suits explainers and product.",
    "sleek futuristic digital art, cold blue-black environment with cyan neon glow, clean geometric forms, volumetric light, high detail, no text, no watermark",
    "#05070d", "#eaf6ff", "#38e1ff"),
  visual("Documentary photo", "Natural light and true colour, like a news feature.",
    "natural documentary photograph, available light, true-to-life colour, candid framing, subtle grain, no text, no watermark",
    "#111418", "#f2f4f6", "#4fb286"),
  visual("Anime", "Clean line art and bright cel-shaded colour.",
    "anime illustration, clean line art, expressive faces, vibrant cel-shaded colour, soft painted backgrounds, no text, no watermark",
    "#0e0b1a", "#f6f3ff", "#ff6fb1"),
  visual("3D cartoon", "Rounded, friendly 3D characters in bright light.",
    "friendly 3D animated cartoon render, rounded shapes, soft studio lighting, bright saturated colour, smooth shading, no text, no watermark",
    "#0b1220", "#ffffff", "#ffb020"),
  visual("Claymation", "Handmade stop-motion look with visible clay texture.",
    "handmade claymation stop-motion look, visible fingerprints in the clay, warm tabletop lighting, miniature set, shallow depth of field, no text, no watermark",
    "#1a120c", "#fff3e0", "#ff7a45"),
  visual("Fantasy painting", "Painterly, dramatic and epic.",
    "epic fantasy oil painting, dramatic sky, rich saturated colour, painterly brushwork, atmospheric depth, no text, no watermark",
    "#0d0a14", "#f5eefc", "#c89bff"),
  visual("Dark and eerie", "Heavy shadow, fog and one sickly light.",
    "dark eerie atmosphere, heavy shadow, fog, desaturated cold colours with one sickly green light, grainy low-light photograph, no text, no watermark",
    "#060908", "#e6efe9", "#7bd88f"),
  visual("Historical painting", "Classical oil painting with dramatic light.",
    "classical historical oil painting, chiaroscuro lighting, muted period palette, visible craquelure, formal composition, no text, no watermark",
    "#14100a", "#f1e6d0", "#c9a24b"),
  visual("Comic / flat illustration", "Bold outlines and a limited palette.",
    "bold flat vector illustration, thick outlines, limited colour palette, halftone shading, graphic and simple, no text, no watermark",
    "#0b0b10", "#ffffff", "#ff4d4d"),
];

const tone = (name: string, instruction: string): SeedOption => seed("tone", name, instruction, { instruction });

const tones: SeedOption[] = [
  tone("Calm and factual", "Calm, clear and factual. Short declarative sentences, no hype, no exclamation marks."),
  tone("Energetic hype", "Fast, energetic and punchy. Strong verbs, momentum in every line, short bursts."),
  tone("Suspenseful", "Hushed and suspenseful. Hold information back, let sentences land slowly, build tension."),
  tone("Inspirational", "Warm and inspiring. Speak directly to the viewer, honest and encouraging, never preachy."),
  tone("Warm storyteller", "Warm, unhurried and personal, like a friend telling a story. Concrete details, gentle humour."),
  tone("Authoritative documentary", "Measured and authoritative, like a documentary narrator. Precise facts, confident and plain."),
  tone("Humorous", "Dry and witty. Light, self-aware humour and unexpected comparisons, never mean."),
  tone("Soothing", "Slow, soft and soothing. Gentle rhythm, calming imagery, nothing startling."),
  tone("Direct and technical", "Direct and technical. Precise terms, no filler, explain the mechanism briefly."),
];

const captions: SeedOption[] = [
  seed("caption_style", "Karaoke", "The word being spoken lights up.", { style: "karaoke", scale: 0.048 }),
  seed("caption_style", "Plain", "The line shown as ordinary subtitles.", { style: "plain", scale: 0.044 }),
  seed("caption_style", "Bold keyword", "Big words with the key word in the accent colour.", { style: "bold", scale: 0.052 }),
  seed("caption_style", "Pop", "Words pop in one by one, in capitals.", { style: "pop", scale: 0.06 }),
  seed("caption_style", "Minimal", "Small, quiet lower-case lines.", { style: "minimal", scale: 0.04 }),
  seed("caption_style", "Off", "No captions.", { style: "off", scale: 0.048 }),
];

const music = (name: string, mood: string): SeedOption => seed("music_mood", name, `Asks for ${mood} music.`, { mood });

const musicMoods: SeedOption[] = [
  music("Ambient", "ambient"),
  music("Lo-fi", "lo-fi"),
  music("Synth", "synth"),
  music("Cinematic / epic", "cinematic and epic"),
  music("Dark suspense", "dark and suspenseful"),
  music("Upbeat", "upbeat"),
  music("Inspirational piano", "inspirational piano"),
  music("Soft sleep", "soft and sleepy"),
];

export const STYLE_SEEDS: ReadonlyArray<SeedOption> = [
  ...contentTypes,
  ...visualStyles,
  ...tones,
  ...captions,
  ...musicMoods,
];

/**
 * The three presets that shipped before styles became data, and the choices that
 * reproduce each. Used once, to give every existing project the look it already had.
 */
export const LEGACY_PRESETS: Readonly<
  Record<string, { visualStyle: string; tone: string; captionStyle: string; musicMood: string }>
> = {
  "11111111-1111-4111-8111-111111111111": {
    visualStyle: "Clean dark",
    tone: "Calm and factual",
    captionStyle: "Karaoke",
    musicMood: "Ambient",
  },
  "22222222-2222-4222-8222-222222222222": {
    visualStyle: "Warm editorial",
    tone: "Warm storyteller",
    captionStyle: "Plain",
    musicMood: "Lo-fi",
  },
  "33333333-3333-4333-8333-333333333333": {
    visualStyle: "Neon tech",
    tone: "Direct and technical",
    captionStyle: "Karaoke",
    musicMood: "Synth",
  },
};
