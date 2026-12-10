import {
  COMPOSITION_FPS,
  dimensionsFor,
  DEFAULT_CAPTION_STYLE,
  DEFAULT_VISUAL_STYLE,
  videoPropsSchema,
  type VideoProps,
  type VideoScene,
  type WordTiming,
} from "@cg/shared";
import { loadWorkspace } from "../data/workspace";
import { storage } from "../storage";

/**
 * Project → composition input.
 *
 * This is the join that makes the pipeline real: scene text, chosen voice take,
 * chosen visual, real audio length and the style preset become one serialisable
 * object that both the browser Player and the worker renderer consume.
 *
 * Signed URLs are absolute because headless Chromium resolves them from the
 * renderer process, not from the app's origin.
 */

const MOTIONS = ["zoom_in", "pan_right", "zoom_out", "pan_left"] as const;

export interface BuildVideoPropsOptions {
  /**
   * How long the signed media links stay valid. The browser preview is fine with
   * the default (1 hour). A render must pass much longer: it may wait in the queue
   * and then run for many minutes, and a link that expires mid-render makes
   * Chromium fail to load an image or the audio.
   */
  urlTtlSeconds?: number;
  /** Build from this script version instead of the active one (a render queued on an older click). */
  versionId?: string;
}

export async function buildVideoProps(
  projectId: string,
  options: BuildVideoPropsOptions = {},
): Promise<VideoProps> {
  const urlOptions = options.urlTtlSeconds ? { expiresInSeconds: options.urlTtlSeconds } : undefined;
  const mediaUrl = (key: string) => storage.url(key, urlOptions);

  const workspace = await loadWorkspace(projectId, { versionId: options.versionId });
  if (!workspace) throw new Error(`project ${projectId} not found`);
  if (workspace.scenes.length === 0) {
    throw new Error("project has no scenes; generate the script first");
  }

  const { project, scenes, assets, musicVolume } = workspace;
  // The look comes from two separate choices: the visual style (colours, font) and the
  // caption style. Anything unset is the plain default.
  const visual = (workspace.styles.visualStyle?.payload ?? DEFAULT_VISUAL_STYLE).theme;
  const isClips = project.pipeline === "clips";
  // A generated clip speaks for itself, so the voice line's word timings do not match what is
  // heard: captions are off unless the workflow fixes a style.
  const caption = isClips
    ? { style: workspace.workflow?.locks.captionStyle ?? "off", scale: DEFAULT_CAPTION_STYLE.scale }
    : (workspace.styles.captionStyle?.payload ?? DEFAULT_CAPTION_STYLE);
  const { width, height } = dimensionsFor(project.aspectRatio);

  const selectedByScene = new Map<
    string,
    {
      voice?: (typeof assets)[number];
      image?: (typeof assets)[number];
      video?: (typeof assets)[number];
    }
  >();

  let musicKey: string | null = null;

  for (const asset of assets) {
    if (!asset.isSelected) continue;
    if (!asset.sceneId) {
      if (asset.kind === "music") musicKey = asset.storageKey;
      continue;
    }
    const entry = selectedByScene.get(asset.sceneId) ?? {};
    if (asset.kind === "voice") entry.voice = asset;
    if (asset.kind === "image") entry.image = asset;
    if (asset.kind === "video") entry.video = asset;
    selectedByScene.set(asset.sceneId, entry);
  }

  const videoScenes: VideoScene[] = [];

  for (const [index, scene] of scenes.entries()) {
    const picked = selectedByScene.get(scene.id);
    const words =
      ((picked?.voice?.meta as { words?: WordTiming[] } | undefined)?.words ?? []) as WordTiming[];

    // Real audio length wins over the estimate. Without a voice take the scene
    // falls back to its planned duration so a silent preview still works.
    // A clip's own length wins: the voice line is only a reference for it.
    const clipSeconds = isClips && picked?.video?.durationMs ? picked.video.durationMs / 1000 : null;
    const seconds = clipSeconds ?? (isClips ? (scene.clipSeconds ?? scene.estSeconds) : (scene.actualSeconds ?? scene.estSeconds)) ?? 2;

    videoScenes.push({
      id: scene.id,
      durationInSeconds: Math.max(0.5, Math.round(seconds * 10) / 10),
      narration: scene.narration,
      onScreenText: scene.onScreenText,
      visualUrl: picked?.image ? await mediaUrl(picked.image.storageKey) : null,
      clipUrl: picked?.video ? await mediaUrl(picked.video.storageKey) : null,
      clipHasAudio: isClips && Boolean(picked?.video),
      // In a clips project the voice line is a reference, not part of the video's sound.
      audioUrl: !isClips && picked?.voice ? await mediaUrl(picked.voice.storageKey) : null,
      words: isClips ? [] : words,
      motion: MOTIONS[index % MOTIONS.length] ?? "zoom_in",
    });
  }

  return videoPropsSchema.parse({
    scenes: videoScenes,
    format: { width, height, fps: COMPOSITION_FPS },
    theme: {
      fontFamily: visual.fontFamily,
      background: visual.background,
      foreground: visual.foreground,
      accent: visual.accent,
      captionStyle: caption.style,
      captionScale: caption.scale,
      fontUrl: null,
    },
    musicUrl: musicKey ? await mediaUrl(musicKey) : null,
    musicVolume: musicVolume ?? 0.12,
    showSafeArea: false,
  });
}
