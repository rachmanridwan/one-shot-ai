import { z } from "zod";
import { CAPTION_STYLES } from "./enums";

/**
 * The video contract.
 *
 * This is the boundary between the editor and Remotion: the API persists a
 * resolved plan of this shape, `@cg/video` renders it in the browser Player and
 * in the worker renderer from the *same* component. Every field is JSON — no
 * Dates, no class instances — because Remotion props must be serializable.
 */

export const wordTimingSchema = z.object({
  word: z.string(),
  startMs: z.number().min(0),
  endMs: z.number().min(0),
});
export type WordTiming = z.infer<typeof wordTimingSchema>;

export const videoSceneSchema = z.object({
  id: z.string().min(1),
  /** Authoritative length. After step 8 this is the real audio length + pad. */
  durationInSeconds: z.number().min(0.5),
  narration: z.string().default(""),
  onScreenText: z.string().nullable().default(null),
  /** Resolved, publicly fetchable media. Null renders the styled placeholder. */
  visualUrl: z.string().nullable().default(null),
  /** Selected narration audio for this scene; null renders it silent. */
  audioUrl: z.string().nullable().default(null),
  /**
   * Short motion clip for this scene (image-to-video). When present it replaces
   * the still in the composition; `visualUrl` stays as the poster frame.
   */
  clipUrl: z.string().nullable().default(null),
  /**
   * The clip carries its own speech (a generated talking clip). It then plays unmuted, and the
   * scene has no separate narration track.
   */
  clipHasAudio: z.boolean().default(false),
  /** Present when voiced; drives karaoke captions. */
  words: z.array(wordTimingSchema).default([]),
  /**
   * Where in the scene's media (its voice, or its clip) this scene starts playing, in seconds.
   * Set by trimming on the timeline; 0 plays from the start.
   */
  mediaStartSeconds: z.number().min(0).default(0),
  /** How loud the scene's own sound is. 1 is as made. */
  volume: z.number().min(0).max(2).default(1),
  /** Where the on-screen text sits, as a fraction of the frame height from the top. Null is the default place. */
  textY: z.number().min(0).max(1).nullable().default(null),
  /** Ken Burns motion for stills, so long-form doesn't look like a slideshow. */
  motion: z.enum(["none", "zoom_in", "zoom_out", "pan_left", "pan_right"]).default("zoom_in"),
});
export type VideoScene = z.infer<typeof videoSceneSchema>;

export const videoThemeSchema = z.object({
  fontFamily: z.string().default("Inter"),
  /**
   * Absolute URL of a woff2 loaded via @font-face inside the composition.
   * Served by our own API so the browser Player and headless Chromium fetch the
   * identical file — `staticFile()` would resolve differently in each.
   */
  fontUrl: z.string().nullable().default(null),
  background: z.string().default("#0b0b0f"),
  foreground: z.string().default("#f5f5f7"),
  accent: z.string().default("#ff5a1f"),
  captionStyle: z.enum(CAPTION_STYLES).default("karaoke"),
  /** Burned-in text size relative to frame height. */
  captionScale: z.number().min(0.02).max(0.12).default(0.048),
});
export type VideoTheme = z.infer<typeof videoThemeSchema>;

export const videoFormatSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().int().positive(),
});
export type VideoFormat = z.infer<typeof videoFormatSchema>;

export const videoPropsSchema = z.object({
  scenes: z.array(videoSceneSchema).min(1),
  /** Frame format travels with the props so one composition serves 9:16 and 16:9. */
  format: videoFormatSchema.default({ width: 1080, height: 1920, fps: 30 }),
  theme: videoThemeSchema.prefault({}),
  /** Music bed; auto-ducked under narration at render time. */
  musicUrl: z.string().nullable().default(null),
  musicVolume: z.number().min(0).max(1).default(0.12),
  /** Draws title-safe guides in the Player only. Never rendered to MP4. */
  showSafeArea: z.boolean().default(false),
});
export type VideoProps = z.infer<typeof videoPropsSchema>;

/** Default theme used until a style preset is applied in step 7. */
export const DEFAULT_VIDEO_THEME: VideoTheme = videoThemeSchema.parse({});

export const DEFAULT_VIDEO_FORMAT: VideoFormat = {
  width: 1080,
  height: 1920,
  fps: 30,
};

export const COMPOSITION_ID = "ContentVideo";
