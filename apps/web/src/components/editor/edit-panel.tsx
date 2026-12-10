import type { Workspace } from "@cg/shared";
import { VideoPlayer, type PlayerRef } from "@cg/video";
import { Loader2, Redo2, Scissors, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { Inspector } from "./inspector";
import { TimeReadout, Timeline } from "./timeline";
import { useEdit, type SaveState } from "./use-edit";

/**
 * Step "Edit": the timeline editor.
 *
 * The AI makes the material; this is where the person puts it together. Everything is an
 * operation on a small edit document that is stored apart from the media (see
 * packages/shared/src/edit.ts), so remaking a picture, voice or clip later keeps the edit, and
 * the preview here is the same video the export renders.
 */

const MIN_ZOOM = 20;
const MAX_ZOOM = 200;

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => (typeof window === "undefined" ? true : window.matchMedia(query).matches));
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

const SAVE_LABEL: Record<SaveState, string> = {
  saved: "Saved",
  unsaved: "Unsaved changes",
  saving: "Saving…",
  error: "Could not save",
  conflict: "Changed elsewhere",
};

export function EditPanel({ projectId, workspace }: { projectId: string; workspace: Workspace }) {
  const edit = useEdit(projectId);
  const playerRef = useRef<PlayerRef>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pxPerSecond, setPxPerSecond] = useState(60);
  const canDrag = useMediaQuery("(min-width: 768px)");
  const boxRef = useRef<HTMLDivElement>(null);

  const { layout, resolved, apply, undo, redo } = edit;
  const fps = resolved?.format.fps ?? 30;
  const totalSeconds = layout.reduce((sum, entry) => sum + entry.duration, 0);
  const selected = layout.find((entry) => entry.item.id === selectedId) ?? null;

  // Open fitted to the width, so the whole video is in view.
  const fitted = useRef(false);
  useLayoutEffect(() => {
    if (fitted.current || !edit.ready || totalSeconds <= 0 || !boxRef.current) return;
    fitted.current = true;
    const width = boxRef.current.clientWidth - 64;
    setPxPerSecond(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(width / totalSeconds))));
  }, [edit.ready, totalSeconds]);

  // If the selected piece is gone (undo, or a cut that renamed it), select nothing.
  useEffect(() => {
    if (selectedId && !layout.some((entry) => entry.item.id === selectedId)) setSelectedId(null);
  }, [layout, selectedId]);

  const playheadSeconds = useCallback(() => (playerRef.current?.getCurrentFrame() ?? 0) / fps, [fps]);
  const seek = useCallback(
    (seconds: number) => {
      const frame = Math.min(Math.max(0, Math.round(seconds * fps)), Math.max(0, Math.round(totalSeconds * fps) - 1));
      playerRef.current?.seekTo(frame);
    },
    [fps, totalSeconds],
  );

  /** Cuts the piece under the playhead in two. */
  const cutAtPlayhead = useCallback(() => {
    const time = playheadSeconds();
    const entry = layout.find((candidate) => time >= candidate.from && time < candidate.from + candidate.duration);
    if (!entry) return;
    apply([{ op: "split", itemId: entry.item.id, at: entry.mediaStart + (time - entry.from) }]);
  }, [apply, layout, playheadSeconds]);

  // Keyboard. Typing in a field never triggers these.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      // On a button, Space and Enter belong to the button.
      if ((tag === "BUTTON" || tag === "A") && (event.key === " " || event.key === "Enter")) return;

      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      } else if (mod || event.altKey) {
        return;
      } else if (event.key === " ") {
        event.preventDefault();
        playerRef.current?.toggle();
      } else if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        cutAtPlayhead();
      } else if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        apply([{ op: "remove", itemId: selectedId }]);
      } else if (event.key === "Escape") {
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apply, undo, redo, cutAtPlayhead, selectedId]);

  if (edit.loadError) {
    return (
      <Card>
        <CardContent className="space-y-3 py-8 text-center text-sm">
          <p className="text-destructive">{edit.loadError}</p>
          <p className="text-xs text-muted-foreground">The editor needs a script and, for a clips project, its clips.</p>
          <Button size="sm" variant="outline" onClick={edit.reload}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }
  if (!edit.ready || !resolved || !edit.doc || !edit.base) {
    return <div className="h-64 animate-pulse rounded-lg border border-border bg-card" />;
  }

  const removed = edit.doc.removed;
  const baseScenes = new Map(edit.base.scenes.map((scene) => [scene.id, scene]));

  return (
    <div ref={boxRef} className="space-y-3">
      {edit.saveState === "conflict" ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
          <span>This video was changed in another tab or window since you opened it. Reload to see the latest. Changes made here since then are not saved.</span>
          <Button size="sm" variant="outline" onClick={edit.reload}>
            Reload
          </Button>
        </div>
      ) : null}

      <div className="grid items-start gap-4 md:grid-cols-[minmax(240px,300px)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="grid place-items-center bg-black/90 p-3">
            <div className="w-full" style={{ maxWidth: "min(100%, 260px)" }}>
              <VideoPlayer inputProps={resolved} playerRef={playerRef} loop={false} spaceToPlay={false} />
            </div>
          </div>
        </Card>

        <Inspector
          entry={selected}
          count={layout.length}
          playheadSeconds={playheadSeconds}
          hasStill={Boolean(selected && !selected.scene.clipUrl)}
          onApply={apply}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" disabled={!edit.canUndo} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Undo2 />
          </Button>
          <Button size="sm" variant="outline" disabled={!edit.canRedo} onClick={redo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <Redo2 />
          </Button>
          <Button size="sm" variant="outline" onClick={cutAtPlayhead} title="Cut the scene under the playhead in two (S)">
            <Scissors /> Cut
          </Button>
        </div>

        <TimeReadout playerRef={playerRef} fps={fps} totalSeconds={totalSeconds} />

        <div className="ml-auto flex items-center gap-2">
          <ZoomOut className="size-3.5 text-muted-foreground" />
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            value={pxPerSecond}
            onChange={(event) => setPxPerSecond(Number(event.target.value))}
            className="w-24 accent-[var(--primary)]"
            aria-label="Timeline zoom"
          />
          <ZoomIn className="size-3.5 text-muted-foreground" />
          <SaveBadge state={edit.saveState} onRetry={edit.retrySave} />
        </div>
      </div>

      {edit.notice ? (
        <p role="status" className="text-[11px] text-destructive">
          {edit.notice}
        </p>
      ) : null}

      <Timeline
        layout={layout}
        totalSeconds={totalSeconds}
        hasMusic={Boolean(resolved.musicUrl)}
        fps={fps}
        playerRef={playerRef}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onSeek={seek}
        onMove={(itemId, toIndex) => apply([{ op: "move", itemId, toIndex }])}
        onTrim={(itemId, range) => apply([{ op: "trim", itemId, ...range }])}
        pxPerSecond={pxPerSecond}
        canDrag={canDrag}
      />

      {removed.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Taken off the timeline ({removed.length})</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border/60">
            {removed.map((item) => {
              const scene = baseScenes.get(item.sceneId);
              return (
                <div key={item.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                  <span className="line-clamp-1 text-xs text-muted-foreground">
                    {scene?.narration || scene?.onScreenText || "Scene"}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => apply([{ op: "restore", itemId: item.id }])}>
                    Put back
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {canDrag
          ? "Drag a scene to reorder it, drag its edges to trim it, click the ruler to move the playhead. "
          : "Select a scene to trim or move it with the panel above. "}
        Space plays, S cuts, Delete takes the selected scene off, Ctrl+Z undoes. Nothing is deleted from the media, and
        remaking a picture, voice or clip from its own step keeps this edit.
        {workspace.removedSceneIds.length > 0
          ? " Scenes taken off the timeline are not made or charged for."
          : ""}
      </p>
    </div>
  );
}

function SaveBadge({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  return (
    <span
      role="status"
      className={cn(
        "inline-flex items-center gap-1 text-[11px]",
        state === "error" || state === "conflict" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {state === "saving" ? <Loader2 className="size-3 animate-spin" /> : null}
      {SAVE_LABEL[state]}
      {state === "error" ? (
        <button type="button" onClick={onRetry} className="underline underline-offset-2">
          Retry
        </button>
      ) : null}
    </span>
  );
}
