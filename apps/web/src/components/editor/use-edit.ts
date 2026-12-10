import {
  EditError,
  applyOps,
  itemRange,
  resolveVideoProps,
  type EditAnswer,
  type EditDoc,
  type EditOp,
  type EditSource,
  type TimelineItem,
  type VideoProps,
  type VideoScene,
} from "@cg/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api } from "@/lib/api";

/**
 * The timeline editor's state.
 *
 * The person's changes are applied here first, on a copy of the edit, so the preview and the
 * timeline answer at once. Every change is an operation (see packages/shared/src/edit.ts), which is
 * also what undo and redo replay and what the AI will produce. A short pause after the last change
 * saves the whole document, naming the revision it came from, so a second browser tab cannot
 * silently overwrite the first.
 */

export type SaveState = "saved" | "unsaved" | "saving" | "error" | "conflict";

/** How many steps back undo goes. */
const HISTORY_LIMIT = 100;
/** Quiet time after the last change before saving. */
const SAVE_DELAY_MS = 700;

interface History {
  doc: EditDoc;
  past: EditDoc[];
  future: EditDoc[];
}

/** One piece of the timeline, with where it plays in the finished video. */
export interface LayoutItem {
  item: TimelineItem;
  scene: VideoScene;
  /** How long the scene's own media is. */
  baseSeconds: number;
  /** Where this piece starts in the media, and where it ends. */
  mediaStart: number;
  mediaEnd: number;
  /** Where it starts in the finished video, and how long it plays. */
  from: number;
  duration: number;
  index: number;
}

export function layoutOf(base: VideoProps, doc: EditDoc, resolved: VideoProps): LayoutItem[] {
  const baseScenes = new Map(base.scenes.map((scene) => [scene.id, scene]));
  const items: LayoutItem[] = [];
  let from = 0;
  doc.items.forEach((item, index) => {
    const scene = resolved.scenes[index];
    const source = baseScenes.get(item.sceneId);
    if (!scene || !source || scene.id !== item.id) return;
    const [mediaStart, mediaEnd] = itemRange(item, source.durationInSeconds);
    items.push({
      item,
      scene,
      baseSeconds: source.durationInSeconds,
      mediaStart,
      mediaEnd,
      from,
      duration: scene.durationInSeconds,
      index,
    });
    from += scene.durationInSeconds;
  });
  return items;
}

export function useEdit(projectId: string) {
  const [loaded, setLoaded] = useState<{ base: VideoProps; sources: EditSource[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [notice, setNotice] = useState<string | null>(null);

  const historyRef = useRef<History | null>(null);
  const sourcesRef = useRef<EditSource[]>([]);
  const revisionRef = useRef(0);
  const savedDocRef = useRef<EditDoc | null>(null);
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commit = useCallback((next: History) => {
    historyRef.current = next;
    setHistory(next);
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const answer: EditAnswer = await api.edit(projectId);
      const sources = answer.base.scenes.map((scene) => ({ sceneId: scene.id, seconds: scene.durationInSeconds }));
      sourcesRef.current = sources;
      revisionRef.current = answer.revision;
      savedDocRef.current = answer.edit;
      conflictRef.current = false;
      setLoaded({ base: answer.base, sources });
      commit({ doc: answer.edit, past: [], future: [] });
      setSaveState("saved");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not open the editor.");
    }
  }, [projectId, commit]);

  useEffect(() => {
    void load();
  }, [load]);

  // --- Saving -------------------------------------------------------------

  const flush = useCallback(async () => {
    if (savingRef.current || conflictRef.current) return;
    const doc = historyRef.current?.doc;
    if (!doc || doc === savedDocRef.current) return;

    savingRef.current = true;
    setSaveState("saving");
    try {
      const saved = await api.saveEdit(projectId, revisionRef.current, doc);
      revisionRef.current = saved.revision;
      savedDocRef.current = doc;
      setSaveState(historyRef.current?.doc === doc ? "saved" : "unsaved");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        conflictRef.current = true;
        setSaveState("conflict");
      } else {
        setSaveState("error");
        setNotice(error instanceof Error ? error.message : "Could not save.");
      }
    } finally {
      savingRef.current = false;
    }
    // Changes made while saving are saved next.
    if (historyRef.current?.doc !== savedDocRef.current && !conflictRef.current) {
      timerRef.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    }
  }, [projectId]);

  const currentDoc = history?.doc;
  useEffect(() => {
    if (!currentDoc || currentDoc === savedDocRef.current || conflictRef.current) return;
    setSaveState((state) => (state === "saving" ? state : "unsaved"));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [currentDoc, flush]);

  // Leaving the screen saves what is waiting; closing the tab warns about it.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (historyRef.current?.doc !== savedDocRef.current && !conflictRef.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (timerRef.current) clearTimeout(timerRef.current);
      void flush();
    };
  }, [flush]);

  // --- Changes --------------------------------------------------------------

  /** Applies operations as one undoable step. Returns false, with a notice, when one is not allowed. */
  const apply = useCallback(
    (ops: EditOp[]): boolean => {
      const current = historyRef.current;
      if (!current) return false;
      try {
        const doc = applyOps(current.doc, ops, { sources: sourcesRef.current });
        commit({ doc, past: [...current.past.slice(-(HISTORY_LIMIT - 1)), current.doc], future: [] });
        setNotice(null);
        return true;
      } catch (error) {
        setNotice(error instanceof EditError ? error.message : "That change is not allowed.");
        return false;
      }
    },
    [commit],
  );

  const undo = useCallback(() => {
    const current = historyRef.current;
    const previous = current?.past[current.past.length - 1];
    if (!current || !previous) return;
    commit({ doc: previous, past: current.past.slice(0, -1), future: [current.doc, ...current.future] });
    setNotice(null);
  }, [commit]);

  const redo = useCallback(() => {
    const current = historyRef.current;
    const next = current?.future[0];
    if (!current || !next) return;
    commit({ doc: next, past: [...current.past, current.doc], future: current.future.slice(1) });
    setNotice(null);
  }, [commit]);

  // --- What the screen reads ----------------------------------------------------

  const resolved = useMemo(
    () => (loaded && history ? resolveVideoProps(loaded.base, history.doc) : null),
    [loaded, history],
  );
  const layout = useMemo(
    () => (loaded && history && resolved ? layoutOf(loaded.base, history.doc, resolved) : []),
    [loaded, history, resolved],
  );

  return {
    ready: loaded !== null && history !== null,
    loadError,
    base: loaded?.base ?? null,
    doc: history?.doc ?? null,
    resolved,
    layout,
    apply,
    undo,
    redo,
    canUndo: (history?.past.length ?? 0) > 0,
    canRedo: (history?.future.length ?? 0) > 0,
    saveState,
    retrySave: () => void flush(),
    reload: () => void load(),
    notice,
    clearNotice: () => setNotice(null),
  };
}
