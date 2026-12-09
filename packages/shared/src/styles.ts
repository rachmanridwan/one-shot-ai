import { z } from "zod";
import { CAPTION_STYLES } from "./enums";

/**
 * Style choices.
 *
 * Every choice that shapes how a video is written and how it looks (what kind of video
 * it is, the picture style, the tone of voice, the captions, the music mood) is a
 * record in the database that the user can edit, copy, archive and add to. Nothing
 * here knows about any particular style: this file only says what shape each kind of
 * record has, so one generic screen can edit all of them.
 *
 * A project stores one optional choice per kind. "No choice" means the app's plain
 * defaults (the first section of the old behaviour), never an error.
 */

export const STYLE_KINDS = [
  "content_type",
  "visual_style",
  "tone",
  "caption_style",
  "music_mood",
] as const;
export type StyleKind = (typeof STYLE_KINDS)[number];

export const STYLE_KIND_LABELS: Readonly<Record<StyleKind, { singular: string; plural: string; hint: string }>> = {
  content_type: {
    singular: "Content type",
    plural: "Content types",
    hint: "What kind of video this is: its parts, the extra details it needs, and how it is reviewed.",
  },
  visual_style: {
    singular: "Visual style",
    plural: "Visual styles",
    hint: "How the pictures look, and the colours and font of the finished video.",
  },
  tone: {
    singular: "Tone",
    plural: "Tones",
    hint: "How the narration sounds, in a sentence the writer follows.",
  },
  caption_style: {
    singular: "Caption style",
    plural: "Caption styles",
    hint: "How the burned-in captions look and move.",
  },
  music_mood: {
    singular: "Music mood",
    plural: "Music moods",
    hint: "The mood asked of the music bed.",
  },
};

const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/, "A colour like #0b0b0f");

// --- Content type ------------------------------------------------------------

/** One part of the video, and roughly how much of it that part takes. */
export const beatSchema = z.object({
  name: z.string().trim().min(1).max(40),
  /** Percent of the running time. Need not add up to exactly 100. */
  share: z.number().min(1).max(100),
  /** What belongs in this part, for the writer. */
  guidance: z.string().trim().max(300).default(""),
});
export type Beat = z.infer<typeof beatSchema>;

/** An extra detail this kind of video needs on the new-project form. */
export const contentInputSchema = z.object({
  key: z.string().regex(/^[a-z][a-zA-Z0-9]{0,23}$/, "Letters and digits, starting with a lowercase letter"),
  label: z.string().trim().min(1).max(60),
  kind: z.enum(["text", "longtext", "number"]).default("text"),
  required: z.boolean().default(false),
});
export type ContentInput = z.infer<typeof contentInputSchema>;

/** What a review scores unless the content type says otherwise. */
export const DEFAULT_REVIEW_CRITERIA = ["hook", "pacing", "clarity", "cta", "loopability"] as const;

export const contentTypePayloadSchema = z
  .object({
    beats: z.array(beatSchema).min(1).max(8),
    inputs: z.array(contentInputSchema).max(4).default([]),
    /** True when the video opens straight into its story, with no separate hook step. */
    skipHook: z.boolean().default(false),
    reviewCriteria: z
      .array(z.string().regex(/^[a-z][a-z0-9]{1,23}$/, "Lowercase letters and digits"))
      .min(1)
      .max(8)
      .default([...DEFAULT_REVIEW_CRITERIA]),
  })
  .superRefine((value, context) => {
    const keys = value.inputs.map((input) => input.key);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: "custom", message: "Each extra detail needs its own key", path: ["inputs"] });
    }
    const names = value.beats.map((beat) => beat.name.toLowerCase());
    if (new Set(names).size !== names.length) {
      context.addIssue({ code: "custom", message: "Each part needs its own name", path: ["beats"] });
    }
  });
export type ContentTypePayload = z.infer<typeof contentTypePayloadSchema>;

// --- The other four kinds ----------------------------------------------------

export const visualStylePayloadSchema = z.object({
  /** One sentence of art direction, in English, added to every picture prompt. */
  imageStyle: z.string().trim().min(1).max(500),
  theme: z.object({
    fontFamily: z.string().trim().min(1).max(60).default("Inter"),
    background: hexColour,
    foreground: hexColour,
    accent: hexColour,
  }),
});
export type VisualStylePayload = z.infer<typeof visualStylePayloadSchema>;

export const tonePayloadSchema = z.object({
  /** How the narration should sound, as an instruction to the writer. */
  instruction: z.string().trim().min(1).max(400),
});
export type TonePayload = z.infer<typeof tonePayloadSchema>;

export const captionStylePayloadSchema = z.object({
  style: z.enum(CAPTION_STYLES),
  /** Text size as a share of the frame height. */
  scale: z.number().min(0.02).max(0.12).default(0.048),
});
export type CaptionStylePayload = z.infer<typeof captionStylePayloadSchema>;

export const musicMoodPayloadSchema = z.object({
  mood: z.string().trim().min(1).max(60),
});
export type MusicMoodPayload = z.infer<typeof musicMoodPayloadSchema>;

export const STYLE_PAYLOAD_SCHEMAS = {
  content_type: contentTypePayloadSchema,
  visual_style: visualStylePayloadSchema,
  tone: tonePayloadSchema,
  caption_style: captionStylePayloadSchema,
  music_mood: musicMoodPayloadSchema,
} as const satisfies Record<StyleKind, z.ZodType>;

export interface StylePayloads {
  content_type: ContentTypePayload;
  visual_style: VisualStylePayload;
  tone: TonePayload;
  caption_style: CaptionStylePayload;
  music_mood: MusicMoodPayload;
}

// --- Wire shapes -------------------------------------------------------------

export const styleOptionSchema = z.object({
  id: z.string(),
  kind: z.enum(STYLE_KINDS),
  name: z.string(),
  description: z.string(),
  payload: z.unknown(),
  /** Came with the app (as editable starter data), not made by a person. */
  isSeed: z.boolean(),
  /** Visible to everyone on this install, not only its maker. */
  shared: z.boolean(),
  /** Made by the person looking at it. */
  mine: z.boolean(),
  /** A sample picture in this style (visual styles only), as a signed URL; null until it is made. */
  previewUrl: z.string().nullable().default(null),
  /** This person may edit or archive it. */
  canEdit: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StyleOption = z.infer<typeof styleOptionSchema>;

/** The one subject every style's sample picture shows, so the styles compare fairly. */
export const STYLE_PREVIEW_SUBJECT =
  "A young woman holding a warm cup of coffee beside a window in the early morning, calm and quiet, a few simple objects around her";

/** Sample pictures for visual styles. No ids means every style the person can change that has none. */
export const generateStylePreviewsInputSchema = z.object({
  styleIds: z.array(z.string()).max(50).optional(),
});
export type GenerateStylePreviewsInput = z.infer<typeof generateStylePreviewsInputSchema>;

export const stylePreviewJobInputSchema = z.object({
  stylePreview: z.object({ styleIds: z.array(z.string()).nullable().optional() }),
});

export const listStylesResponseSchema = z.object({ options: z.array(styleOptionSchema) });
export type ListStylesResponse = z.infer<typeof listStylesResponseSchema>;

export const createStyleInputSchema = z.object({
  kind: z.enum(STYLE_KINDS),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  /** Checked against the shape for `kind` by the server. */
  payload: z.unknown(),
});
export type CreateStyleInput = z.infer<typeof createStyleInputSchema>;

export const updateStyleInputSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  payload: z.unknown().optional(),
});
export type UpdateStyleInput = z.infer<typeof updateStyleInputSchema>;

/** The five choices a project holds. Each is optional, and null clears it. */
export const projectStylesInputSchema = z.object({
  contentTypeId: z.string().nullable().optional(),
  visualStyleId: z.string().nullable().optional(),
  toneId: z.string().nullable().optional(),
  captionStyleId: z.string().nullable().optional(),
  musicMoodId: z.string().nullable().optional(),
  /** Values for the content type's extra details, keyed by each detail's key. */
  contentInputs: z.record(z.string(), z.string().max(2000)).optional(),
});
export type ProjectStylesInput = z.infer<typeof projectStylesInputSchema>;

/** A project's choices, resolved to their contents, as the workspace carries them. */
const resolved = <T extends z.ZodType>(payload: T) =>
  z.object({ id: z.string(), name: z.string(), payload }).nullable();

export const projectStylesSchema = z.object({
  contentType: resolved(contentTypePayloadSchema),
  visualStyle: resolved(visualStylePayloadSchema),
  tone: resolved(tonePayloadSchema),
  captionStyle: resolved(captionStylePayloadSchema),
  musicMood: resolved(musicMoodPayloadSchema),
});
export type ProjectStyles = z.infer<typeof projectStylesSchema>;

export const NO_STYLES: ProjectStyles = {
  contentType: null,
  visualStyle: null,
  tone: null,
  captionStyle: null,
  musicMood: null,
};

// --- Defaults: what an unset choice means -----------------------------------

/** The plain look a project gets when no visual style is chosen. */
export const DEFAULT_VISUAL_STYLE: VisualStylePayload = {
  imageStyle:
    "cinematic photography, moody low-key lighting, near-black background with a single warm orange accent light, shallow depth of field, high contrast, no text, no watermark",
  theme: { fontFamily: "Inter", background: "#0b0b0f", foreground: "#f4f4f6", accent: "#ff5a1f" },
};

export const DEFAULT_CAPTION_STYLE: CaptionStylePayload = { style: "karaoke", scale: 0.048 };

export const DEFAULT_MUSIC_MOOD = "ambient";

// --- Pure helpers, tested ----------------------------------------------------

/**
 * The beat each scene belongs to, from how many scenes there are: scene 0 is in the
 * first beat, and each beat covers its share of the scenes in order. Used when a
 * writer did not label scenes, or labelled one with a name that is not a beat.
 */
export function assignBeats(sceneCount: number, beats: ReadonlyArray<Pick<Beat, "name" | "share">>): string[] {
  if (sceneCount <= 0 || beats.length === 0) return [];
  const total = beats.reduce((sum, beat) => sum + beat.share, 0);
  const names: string[] = [];
  for (let index = 0; index < sceneCount; index += 1) {
    // Position of this scene's midpoint along the video, 0..1.
    const position = (index + 0.5) / sceneCount;
    let cumulative = 0;
    let chosen = beats[beats.length - 1]!.name;
    for (const beat of beats) {
      cumulative += beat.share / total;
      if (position <= cumulative + 1e-9) {
        chosen = beat.name;
        break;
      }
    }
    names.push(chosen);
  }
  return names;
}

/** A beat label the writer gave, if it names a real beat (any case); otherwise null. */
export function matchBeat(label: string | null | undefined, beats: ReadonlyArray<Pick<Beat, "name">>): string | null {
  if (!label) return null;
  const wanted = label.trim().toLowerCase();
  return beats.find((beat) => beat.name.toLowerCase() === wanted)?.name ?? null;
}

/** The parts of the video as one block of text for the writer. */
export function describeBeats(beats: ReadonlyArray<Beat>): string {
  return beats
    .map((beat, index) => `${index + 1}. ${beat.name} (about ${Math.round(beat.share)}% of the time)${beat.guidance ? `: ${beat.guidance}` : ""}`)
    .join("\n");
}

/** What a review scores for this content type. Loopability only applies to short videos. */
export function criteriaFor(
  contentType: Pick<ContentTypePayload, "reviewCriteria"> | null,
  options: { usesChapters: boolean },
): string[] {
  const base = contentType?.reviewCriteria ?? [...DEFAULT_REVIEW_CRITERIA];
  return options.usesChapters ? base.filter((criterion) => criterion !== "loopability") : base;
}

const CRITERION_LABELS: Readonly<Record<string, string>> = { cta: "CTA" };

/** "pacing" becomes "Pacing", "cta" becomes "CTA". */
export function criterionLabel(key: string): string {
  return CRITERION_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Cleans the values entered for a content type's extra details: drops keys the type
 * does not define, trims, checks numbers, and lists the required ones still empty.
 */
export function normaliseContentInputs(
  definitions: ReadonlyArray<ContentInput>,
  raw: Record<string, string> | undefined,
): { values: Record<string, string>; missing: string[]; invalid: string[] } {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const definition of definitions) {
    const value = (raw?.[definition.key] ?? "").trim();
    if (value === "") {
      if (definition.required) missing.push(definition.label);
      continue;
    }
    if (definition.kind === "number" && !Number.isFinite(Number(value))) {
      invalid.push(definition.label);
      continue;
    }
    values[definition.key] = value;
  }
  return { values, missing, invalid };
}
