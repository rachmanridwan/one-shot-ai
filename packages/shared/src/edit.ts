import { z } from "zod";
import { videoSceneSchema, type VideoProps, type VideoScene } from "./video";

/**
 * The edit layer.
 *
 * The AI makes material (a script, pictures, voices, clips) and the person edits how it is put
 * together: what is trimmed, in which order, what text sits where, how loud each scene is. Those
 * decisions are stored here, apart from the material, as a small JSON document per script
 * version. An edit never changes a source file, so remaking a picture or a voice keeps the edit,
 * and the preview and the export both come from the same `resolveVideoProps`.
 *
 * Everything here is pure (no database, no browser), so the editor, the server and the tests
 * run exactly the same code.
 */

/** The shortest a piece of the timeline may be, in seconds. */
export const MIN_ITEM_SECONDS = 0.5;

const motionSchema = videoSceneSchema.shape.motion;

/** One piece of the timeline: all or part of one scene, with how it is shown. */
export const timelineItemSchema = z.object({
  /** A scene's first piece has the scene's own id, so an unedited timeline looks like the scenes. */
  id: z.string().min(1),
  sceneId: z.string().min(1),
  /** Where in the scene's media this piece starts and ends, in seconds. A null end means the end. */
  trimStart: z.number().min(0).default(0),
  trimEnd: z.number().min(0).nullable().default(null),
  /** Replaces the scene's on-screen text. Absent means the scene's own; null hides it. */
  textOverride: z.string().max(200).nullable().optional(),
  /** Where the on-screen text sits, as a fraction of the frame height from the top. Null is the default place. */
  textY: z.number().min(0).max(1).nullable().default(null),
  /** How loud this piece's own sound is (voice, or a clip's own speech). 1 is as made. */
  volume: z.number().min(0).max(2).default(1),
  /** Replaces the camera move of a still. Null means the automatic one. */
  motion: motionSchema.nullable().default(null),
  /** How long the scene's media was when this piece was last checked. */
  sourceSeconds: z.number().min(0).nullable().default(null),
  /** The media changed length since this was set, so it needs a look. */
  needsCheck: z.boolean().default(false),
});
export type TimelineItem = z.infer<typeof timelineItemSchema>;

export const EDIT_SCHEMA_VERSION = 1;

export const editDocSchema = z.object({
  schema: z.literal(EDIT_SCHEMA_VERSION).default(EDIT_SCHEMA_VERSION),
  /** The timeline, in playing order. */
  items: z.array(timelineItemSchema).max(300),
  /** Pieces taken off the timeline, kept so they can be put back as they were. */
  removed: z.array(timelineItemSchema).max(300).default([]),
});
export type EditDoc = z.infer<typeof editDocSchema>;

/** How long each scene's media is: the part of the project an edit is measured against. */
export interface EditSource {
  sceneId: string;
  seconds: number;
}

export class EditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditError";
  }
}

/** What GET /projects/:id/edit answers: the edit, its revision, and the video as the pipeline built it. */
export interface EditAnswer {
  versionId: string | null;
  revision: number;
  edit: EditDoc;
  base: VideoProps;
}

// --- Building and repairing a document -------------------------------------

function freshItem(source: EditSource): TimelineItem {
  return timelineItemSchema.parse({ id: source.sceneId, sceneId: source.sceneId, sourceSeconds: round(source.seconds) });
}

/** The edit of a project nobody has edited: every scene, whole, in order. */
export function defaultEdit(sources: readonly EditSource[]): EditDoc {
  return { schema: EDIT_SCHEMA_VERSION, items: sources.map(freshItem), removed: [] };
}

/** Where a piece plays in its scene's media, clamped to what the media really has. */
export function itemRange(item: Pick<TimelineItem, "trimStart" | "trimEnd">, sceneSeconds: number): [number, number] {
  const end = Math.min(item.trimEnd ?? sceneSeconds, sceneSeconds);
  const start = Math.min(Math.max(0, item.trimStart), Math.max(0, end - MIN_ITEM_SECONDS));
  return [start, Math.max(end, Math.min(sceneSeconds, start + MIN_ITEM_SECONDS))];
}

const round = (value: number) => Math.round(value * 100) / 100;

/** An id for a piece made by a split. Only has to be unique within one document. */
const randomItemId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * Brings a stored document in line with the scenes as they are now. Pieces of scenes that no
 * longer exist are dropped, scenes that are not in the document yet are added at the end, and a
 * trim that no longer fits because a voice or a clip was remade at another length is clamped and
 * marked for a look. A project with no document gets the default one.
 */
export function reconcileEdit(doc: EditDoc | null | undefined, sources: readonly EditSource[]): EditDoc {
  if (!doc) return defaultEdit(sources);
  const seconds = new Map(sources.map((source) => [source.sceneId, source.seconds]));

  const fit = (item: TimelineItem): TimelineItem | null => {
    const duration = seconds.get(item.sceneId);
    if (duration === undefined) return null;
    const changed = item.sourceSeconds !== null && Math.abs(item.sourceSeconds - duration) > 0.05;
    const outOfRange = item.trimStart > duration - MIN_ITEM_SECONDS + 1e-9 || (item.trimEnd !== null && item.trimEnd > duration + 1e-9);
    if (!changed && !outOfRange) return { ...item, sourceSeconds: round(duration) };

    const [start, end] = itemRange(item, duration);
    return {
      ...item,
      trimStart: round(start),
      trimEnd: item.trimEnd === null ? null : round(end),
      sourceSeconds: round(duration),
      needsCheck: true,
    };
  };

  const items = doc.items.map(fit).filter((item): item is TimelineItem => item !== null);
  const removed = doc.removed.map(fit).filter((item): item is TimelineItem => item !== null);
  const known = new Set([...items, ...removed].map((item) => item.sceneId));
  const added = sources.filter((source) => !known.has(source.sceneId)).map(freshItem);
  return { schema: EDIT_SCHEMA_VERSION, items: [...items, ...added], removed };
}

/** Scenes taken off the timeline entirely: nothing of them plays, so nothing should be made for them. */
export function removedSceneIds(doc: EditDoc | null | undefined): string[] {
  if (!doc) return [];
  const playing = new Set(doc.items.map((item) => item.sceneId));
  return [...new Set(doc.removed.map((item) => item.sceneId))].filter((id) => !playing.has(id));
}

/** The scenes still in the video: those not taken off the timeline. */
export function scenesInUse<T extends { id: string }>(scenes: readonly T[], removedIds: readonly string[] | undefined): T[] {
  if (!removedIds || removedIds.length === 0) return [...scenes];
  const gone = new Set(removedIds);
  return scenes.filter((scene) => !gone.has(scene.id));
}

// --- Operations ---------------------------------------------------------------

const itemId = z.string().min(1);

/**
 * Every change to a timeline, as data. The timeline screen, undo and the AI all produce these,
 * and `applyOps` is the only thing that carries them out.
 */
export const editOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("trim"), itemId, start: z.number().min(0).optional(), end: z.number().min(0).nullable().optional() }),
  z.object({ op: z.literal("split"), itemId, at: z.number().min(0) }),
  z.object({ op: z.literal("move"), itemId, toIndex: z.number().int().min(0) }),
  z.object({ op: z.literal("remove"), itemId }),
  z.object({ op: z.literal("restore"), itemId, toIndex: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("setText"), itemId, text: z.string().max(200).nullable() }),
  z.object({ op: z.literal("resetText"), itemId }),
  z.object({ op: z.literal("setTextY"), itemId, y: z.number().min(0).max(1).nullable() }),
  z.object({ op: z.literal("setVolume"), itemId, volume: z.number().min(0).max(2) }),
  z.object({ op: z.literal("setMotion"), itemId, motion: motionSchema.nullable() }),
  z.object({ op: z.literal("confirm"), itemId }),
]);
export type EditOp = z.infer<typeof editOpSchema>;

export interface ApplyContext {
  sources: readonly EditSource[];
  /** Makes the id of a piece made by a split. Defaults to a random one. */
  newId?: () => string;
}

/**
 * Applies operations to a document and returns the new one; the input is not changed. All or
 * nothing: if any operation is not allowed, an `EditError` says why and nothing is applied.
 */
export function applyOps(doc: EditDoc, ops: readonly EditOp[], context: ApplyContext): EditDoc {
  const seconds = new Map(context.sources.map((source) => [source.sceneId, source.seconds]));
  const newId = context.newId ?? randomItemId;
  let items = doc.items.map((item) => ({ ...item }));
  let removed = doc.removed.map((item) => ({ ...item }));

  const find = (id: string) => {
    const index = items.findIndex((item) => item.id === id);
    const item = items[index];
    if (!item) throw new EditError("that piece is not on the timeline");
    return { index, item };
  };
  const durationOf = (item: TimelineItem) => {
    const value = seconds.get(item.sceneId);
    if (value === undefined) throw new EditError("that scene has no media to edit");
    return value;
  };
  const touch = (index: number, change: Partial<TimelineItem>) => {
    items[index] = { ...items[index]!, ...change, needsCheck: false };
  };

  for (const raw of ops) {
    const op = editOpSchema.parse(raw);
    switch (op.op) {
      case "trim": {
        const { index, item } = find(op.itemId);
        const duration = durationOf(item);
        const [currentStart, currentEnd] = itemRange(item, duration);
        const start = op.start ?? currentStart;
        const end = op.end === undefined ? currentEnd : (op.end ?? duration);
        if (end > duration + 1e-9) throw new EditError("the end is past the end of the media");
        if (end - start < MIN_ITEM_SECONDS - 1e-9) throw new EditError(`a piece cannot be shorter than ${MIN_ITEM_SECONDS} seconds`);
        touch(index, { trimStart: round(start), trimEnd: Math.abs(end - duration) < 0.005 ? null : round(end) });
        break;
      }
      case "split": {
        const { index, item } = find(op.itemId);
        const [start, end] = itemRange(item, durationOf(item));
        if (op.at < start + MIN_ITEM_SECONDS - 1e-9 || op.at > end - MIN_ITEM_SECONDS + 1e-9) {
          throw new EditError(`split at least ${MIN_ITEM_SECONDS} seconds from either end of the piece`);
        }
        const first: TimelineItem = { ...item, trimEnd: round(op.at), needsCheck: false };
        const second: TimelineItem = { ...item, id: newId(), trimStart: round(op.at), needsCheck: false };
        items.splice(index, 1, first, second);
        break;
      }
      case "move": {
        const { index, item } = find(op.itemId);
        const target = Math.min(op.toIndex, items.length - 1);
        items.splice(index, 1);
        items.splice(target, 0, item);
        break;
      }
      case "remove": {
        const { index, item } = find(op.itemId);
        if (items.length <= 1) throw new EditError("a video needs at least one piece");
        items.splice(index, 1);
        removed.push(item);
        break;
      }
      case "restore": {
        const index = removed.findIndex((item) => item.id === op.itemId);
        const item = removed[index];
        if (!item) throw new EditError("that piece was not removed");
        removed.splice(index, 1);
        items.splice(Math.min(op.toIndex ?? items.length, items.length), 0, item);
        break;
      }
      case "setText":
        touch(find(op.itemId).index, { textOverride: op.text });
        break;
      case "resetText": {
        const { index, item } = find(op.itemId);
        const { textOverride: _dropped, ...rest } = item;
        items[index] = { ...rest, needsCheck: false };
        break;
      }
      case "setTextY":
        touch(find(op.itemId).index, { textY: op.y });
        break;
      case "setVolume":
        touch(find(op.itemId).index, { volume: op.volume });
        break;
      case "setMotion":
        touch(find(op.itemId).index, { motion: op.motion });
        break;
      case "confirm": {
        const { index, item } = find(op.itemId);
        items[index] = { ...item, needsCheck: false };
        break;
      }
    }
  }
  return { schema: EDIT_SCHEMA_VERSION, items, removed };
}

// --- Turning a document into the video --------------------------------------

const MIN_SCENE_SECONDS = 0.5;

/**
 * The one place an edit becomes a video. `base` is the project's video as the pipeline built it
 * (one scene per scene, no edits); the result is what the preview plays and the export renders.
 * With no document it returns `base` itself, so a project nobody edited renders exactly as before.
 */
export function resolveVideoProps(base: VideoProps, doc: EditDoc | null | undefined): VideoProps {
  if (!doc) return base;
  const byId = new Map(base.scenes.map((scene) => [scene.id, scene]));
  const scenes: VideoScene[] = [];

  for (const item of doc.items) {
    const scene = byId.get(item.sceneId);
    if (!scene) continue;
    const duration = scene.durationInSeconds;
    const [start, end] = itemRange(item, duration);
    const startMs = start * 1000;
    const endMs = end * 1000;

    scenes.push({
      ...scene,
      id: item.id,
      durationInSeconds: Math.max(MIN_SCENE_SECONDS, round(end - start)),
      mediaStartSeconds: scene.mediaStartSeconds + start,
      // Words keep their place in the sound: shift them to the trimmed start, drop the ones outside it.
      words: scene.words
        .filter((word) => word.endMs > startMs && word.startMs < endMs)
        .map((word) => ({ ...word, startMs: Math.max(0, word.startMs - startMs), endMs: Math.max(0, word.endMs - startMs) })),
      onScreenText: item.textOverride === undefined ? scene.onScreenText : item.textOverride,
      textY: item.textY,
      volume: scene.volume * item.volume,
      motion: item.motion ?? scene.motion,
    });
  }
  return scenes.length === 0 ? base : { ...base, scenes };
}
