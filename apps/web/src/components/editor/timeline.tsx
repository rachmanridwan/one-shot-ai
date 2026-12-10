import { MIN_ITEM_SECONDS } from "@cg/shared";
import type { PlayerRef } from "@cg/video";
import { AlertTriangle, Music2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { cn } from "@/lib/utils";
import type { LayoutItem } from "./use-edit";

/**
 * The timeline: scenes as blocks in playing order, a text lane and a music lane under them, a
 * ruler to seek on, and a playhead that follows the player.
 *
 * Dragging a block reorders it, dragging a block's edge trims it, and clicking selects it. Both
 * drags only show a preview while the pointer is down and report one change when it is released,
 * so each is a single undo step. Everything a drag does can also be done from the side panel with
 * buttons and number fields, so none of it depends on dragging (and touch screens skip the drags).
 *
 * There is deliberately no animation here: this is a tool used many times in a row, and anything
 * that eases would only make it feel behind the pointer.
 */

const RULER_HEIGHT = 24;
const BLOCK_HEIGHT = 64;
const LANE_HEIGHT = 22;
/** A pointer must move this far before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 4;
const EDGE_PX = 8;

export function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${(safe - minutes * 60).toFixed(1).padStart(4, "0")}`;
}

interface TimelineProps {
  layout: LayoutItem[];
  totalSeconds: number;
  hasMusic: boolean;
  fps: number;
  playerRef: RefObject<PlayerRef | null>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSeek: (seconds: number) => void;
  onMove: (itemId: string, toIndex: number) => void;
  onTrim: (itemId: string, range: { start?: number; end?: number }) => void;
  pxPerSecond: number;
  canDrag: boolean;
}

type Gesture =
  | { kind: "move"; id: string; startX: number; dx: number; moved: boolean }
  | { kind: "trim"; id: string; edge: "start" | "end"; startX: number; dSeconds: number };

export function Timeline({
  layout,
  totalSeconds,
  hasMusic,
  fps,
  playerRef,
  selectedId,
  onSelect,
  onSeek,
  onMove,
  onTrim,
  pxPerSecond,
  canDrag,
}: TimelineProps) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const scrubbing = useRef(false);

  const secondsAt = (clientX: number) => {
    const rect = innerRef.current?.getBoundingClientRect();
    return rect ? Math.min(Math.max(0, (clientX - rect.left) / pxPerSecond), totalSeconds) : 0;
  };

  // --- Seeking on the ruler -------------------------------------------------

  const startScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    scrubbing.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    onSeek(secondsAt(event.clientX));
  };
  const moveScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubbing.current) onSeek(secondsAt(event.clientX));
  };
  const endScrub = () => {
    scrubbing.current = false;
  };

  // --- Dragging blocks -------------------------------------------------------

  const centreOf = (entry: LayoutItem) => (entry.from + entry.duration / 2) * pxPerSecond;
  const targetIndexFor = (id: string, dx: number): number => {
    const dragged = layout.find((entry) => entry.item.id === id);
    if (!dragged) return 0;
    const centre = centreOf(dragged) + dx;
    return layout.filter((entry) => entry.item.id !== id && centreOf(entry) < centre).length;
  };

  const blockPointerDown = (event: ReactPointerEvent<HTMLDivElement>, entry: LayoutItem) => {
    // A second finger or button mid-drag must not take over the drag in progress.
    if (gesture || event.button !== 0) return;
    onSelect(entry.item.id);
    if (!canDrag) {
      onSeek(secondsAt(event.clientX));
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setGesture({ kind: "move", id: entry.item.id, startX: event.clientX, dx: 0, moved: false });
  };

  const edgePointerDown = (event: ReactPointerEvent<HTMLDivElement>, entry: LayoutItem, edge: "start" | "end") => {
    if (gesture || event.button !== 0 || !canDrag) return;
    event.stopPropagation();
    onSelect(entry.item.id);
    event.currentTarget.setPointerCapture(event.pointerId);
    setGesture({ kind: "trim", id: entry.item.id, edge, startX: event.clientX, dSeconds: 0 });
  };

  /** How far an edge may move, in seconds: not past the media, and never leaving less than the minimum. */
  const trimLimits = (entry: LayoutItem, edge: "start" | "end"): [number, number] => {
    const kept = entry.mediaEnd - entry.mediaStart;
    return edge === "end"
      ? [-(kept - MIN_ITEM_SECONDS), entry.baseSeconds - entry.mediaEnd]
      : [-entry.mediaStart, kept - MIN_ITEM_SECONDS];
  };

  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    const dx = event.clientX - gesture.startX;
    if (gesture.kind === "move") {
      setGesture({ ...gesture, dx, moved: gesture.moved || Math.abs(dx) > DRAG_THRESHOLD_PX });
      return;
    }
    const entry = layout.find((candidate) => candidate.item.id === gesture.id);
    if (!entry) return;
    const [low, high] = trimLimits(entry, gesture.edge);
    setGesture({ ...gesture, dSeconds: Math.min(Math.max(dx / pxPerSecond, low), high) });
  };

  const pointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    const finished = gesture;
    setGesture(null);
    if (finished.kind === "move") {
      if (!finished.moved) {
        onSeek(secondsAt(event.clientX));
        return;
      }
      const target = targetIndexFor(finished.id, finished.dx);
      const current = layout.findIndex((entry) => entry.item.id === finished.id);
      if (target !== current) onMove(finished.id, target);
      return;
    }
    const entry = layout.find((candidate) => candidate.item.id === finished.id);
    if (!entry || Math.abs(finished.dSeconds) < 0.05) return;
    onTrim(
      finished.id,
      finished.edge === "end" ? { end: entry.mediaEnd + finished.dSeconds } : { start: entry.mediaStart + finished.dSeconds },
    );
  };

  const cancelGesture = () => setGesture(null);

  // A drag cancelled with Escape goes back to where it was.
  useEffect(() => {
    if (!gesture) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGesture(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gesture]);

  // --- Layout of one block, with the drag preview applied --------------------

  const geometry = (entry: LayoutItem) => {
    let left = entry.from * pxPerSecond;
    let width = entry.duration * pxPerSecond;
    let translate = 0;
    if (gesture?.kind === "trim" && gesture.id === entry.item.id) {
      if (gesture.edge === "end") width += gesture.dSeconds * pxPerSecond;
      else {
        left += gesture.dSeconds * pxPerSecond;
        width -= gesture.dSeconds * pxPerSecond;
      }
    }
    if (gesture?.kind === "move" && gesture.id === entry.item.id && gesture.moved) translate = gesture.dx;
    return { left, width: Math.max(width, 2), translate };
  };

  const dropMarker = (() => {
    if (gesture?.kind !== "move" || !gesture.moved) return null;
    const others = layout.filter((entry) => entry.item.id !== gesture.id);
    const target = targetIndexFor(gesture.id, gesture.dx);
    const seconds = others.slice(0, target).reduce((sum, entry) => sum + entry.duration, 0);
    return seconds * pxPerSecond;
  })();

  const tick = [0.5, 1, 2, 5, 10, 15, 30, 60].find((step) => step * pxPerSecond >= 56) ?? 60;
  const ticks = Array.from({ length: Math.floor(totalSeconds / tick) + 1 }, (_, i) => i * tick);
  const innerWidth = Math.max(totalSeconds * pxPerSecond + 48, 240);

  // Keep the playhead in view while playing.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const follow = (event: { detail: { frame: number } }) => {
      const box = scroller.current;
      if (!box || !player.isPlaying()) return;
      const x = (event.detail.frame / fps) * pxPerSecond;
      if (x > box.scrollLeft + box.clientWidth - 32 || x < box.scrollLeft) box.scrollLeft = Math.max(0, x - 32);
    };
    player.addEventListener("frameupdate", follow);
    return () => player.removeEventListener("frameupdate", follow);
  }, [playerRef, fps, pxPerSecond]);

  return (
    <div ref={scroller} className="overflow-x-auto rounded-lg border border-border bg-card" onPointerCancel={cancelGesture}>
      <div ref={innerRef} className="relative select-none" style={{ width: innerWidth }}>
        {/* Ruler: press and drag to scrub. */}
        <div
          className="relative cursor-pointer border-b border-border/60 bg-secondary/40"
          style={{ height: RULER_HEIGHT }}
          onPointerDown={startScrub}
          onPointerMove={moveScrub}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
          aria-label="Time ruler"
        >
          {ticks.map((seconds) => (
            <span
              key={seconds}
              className="absolute top-0 h-full border-l border-border/70 pl-1 pt-1 font-mono text-[10px] leading-none text-muted-foreground"
              style={{ left: seconds * pxPerSecond }}
            >
              {formatTime(seconds)}
            </span>
          ))}
        </div>

        {/* Scene blocks. */}
        <div
          className="relative"
          style={{ height: BLOCK_HEIGHT + 16 }}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerDown={(event) => {
            // Empty space: deselect and seek.
            if (event.target === event.currentTarget) {
              onSelect(null);
              startScrub(event);
            }
          }}
        >
          {layout.map((entry) => {
            const { left, width, translate } = geometry(entry);
            const selected = entry.item.id === selectedId;
            const dragging = gesture?.kind === "move" && gesture.id === entry.item.id && gesture.moved;
            return (
              <div
                key={entry.item.id}
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                aria-label={`Scene ${entry.index + 1}, ${entry.duration.toFixed(1)} seconds`}
                onPointerDown={(event) => blockPointerDown(event, entry)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    // The window shortcuts must not also see this Space.
                    event.stopPropagation();
                    onSelect(entry.item.id);
                    onSeek(entry.from);
                  }
                }}
                className={cn(
                  "group absolute top-2 overflow-hidden rounded-md border bg-secondary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/25",
                  canDrag ? "cursor-grab" : "cursor-pointer",
                  dragging && "z-20 cursor-grabbing opacity-90 shadow-md",
                  selected ? "border-primary ring-2 ring-primary/30" : "border-border",
                )}
                style={{
                  left,
                  width,
                  height: BLOCK_HEIGHT,
                  transform: translate ? `translateX(${translate}px)` : undefined,
                  backgroundImage: entry.scene.visualUrl ? `url(${entry.scene.visualUrl})` : undefined,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                  touchAction: canDrag ? "none" : "auto",
                }}
              >
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-black/10" />
                <div className="relative flex h-full flex-col justify-between p-1.5 text-white">
                  <div className="flex items-center gap-1 text-[10px] font-medium leading-none">
                    <span className="rounded bg-black/55 px-1 py-0.5 font-mono">{String(entry.index + 1).padStart(2, "0")}</span>
                    {entry.item.needsCheck ? <AlertTriangle className="size-3 text-warning-dot" aria-label="Needs a look" /> : null}
                    {entry.scene.volume <= 0 ? <VolumeX className="size-3" aria-label="Muted" /> : null}
                    <span className="ml-auto font-mono text-[9px] font-normal text-white/80">{entry.duration.toFixed(1)}s</span>
                  </div>
                  <div className="truncate text-[10px] leading-tight text-white/90">
                    {entry.scene.narration || entry.scene.onScreenText || ""}
                  </div>
                </div>

                {canDrag ? (
                  <>
                    <div
                      onPointerDown={(event) => edgePointerDown(event, entry, "start")}
                      className={cn(
                        "absolute inset-y-0 left-0 cursor-ew-resize bg-primary/0",
                        selected ? "bg-primary/60" : "[@media(hover:hover)_and_(pointer:fine)]:group-hover:bg-white/40",
                      )}
                      style={{ width: EDGE_PX }}
                      aria-hidden
                    />
                    <div
                      onPointerDown={(event) => edgePointerDown(event, entry, "end")}
                      className={cn(
                        "absolute inset-y-0 right-0 cursor-ew-resize bg-primary/0",
                        selected ? "bg-primary/60" : "[@media(hover:hover)_and_(pointer:fine)]:group-hover:bg-white/40",
                      )}
                      style={{ width: EDGE_PX }}
                      aria-hidden
                    />
                  </>
                ) : null}
              </div>
            );
          })}

          {dropMarker !== null ? (
            <div className="pointer-events-none absolute top-1 z-30 w-0.5 rounded bg-primary" style={{ left: dropMarker, height: BLOCK_HEIGHT + 8 }} />
          ) : null}

          {gesture?.kind === "trim" ? (
            <div className="pointer-events-none absolute -top-1 left-2 z-30 rounded bg-foreground px-1.5 py-0.5 font-mono text-[10px] text-background">
              {gesture.dSeconds >= 0 ? "+" : ""}
              {gesture.dSeconds.toFixed(2)}s
            </div>
          ) : null}
        </div>

        {/* Text lane. */}
        <div className="relative border-t border-border/60" style={{ height: LANE_HEIGHT + 4 }}>
          {layout.map((entry) => {
            const { left, width } = geometry(entry);
            const text = entry.scene.onScreenText;
            if (!text) return null;
            return (
              <button
                key={entry.item.id}
                type="button"
                onClick={() => {
                  onSelect(entry.item.id);
                  onSeek(entry.from);
                }}
                className={cn(
                  "absolute top-1 truncate rounded px-1.5 text-left text-[10px] leading-5",
                  entry.item.id === selectedId ? "bg-primary-soft text-primary" : "bg-secondary text-secondary-foreground",
                )}
                style={{ left: left + 2, width: Math.max(width - 4, 2), height: LANE_HEIGHT }}
                title={text}
              >
                {text}
              </button>
            );
          })}
        </div>

        {/* Music lane. */}
        <div className="relative border-t border-border/60" style={{ height: LANE_HEIGHT + 4 }}>
          {hasMusic ? (
            <div
              className="absolute top-1 flex items-center gap-1 rounded bg-primary-soft px-1.5 text-[10px] leading-5 text-primary"
              style={{ left: 2, width: Math.max(totalSeconds * pxPerSecond - 4, 2), height: LANE_HEIGHT }}
            >
              <Music2 className="size-3" /> Music bed
            </div>
          ) : (
            <span className="absolute left-1 top-1 text-[10px] leading-5 text-muted-foreground/70">No music bed</span>
          )}
        </div>

        <Playhead playerRef={playerRef} fps={fps} pxPerSecond={pxPerSecond} />
      </div>
    </div>
  );
}

/** The line that follows the player. It keeps its own state, so a playing video does not re-draw the timeline 30 times a second. */
function Playhead({ playerRef, fps, pxPerSecond }: { playerRef: RefObject<PlayerRef | null>; fps: number; pxPerSecond: number }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    setFrame(player.getCurrentFrame());
    const onFrame = (event: { detail: { frame: number } }) => setFrame(event.detail.frame);
    player.addEventListener("frameupdate", onFrame);
    player.addEventListener("seeked", onFrame);
    return () => {
      player.removeEventListener("frameupdate", onFrame);
      player.removeEventListener("seeked", onFrame);
    };
  }, [playerRef]);

  return (
    <div
      className="pointer-events-none absolute top-0 z-40 h-full w-px bg-destructive"
      style={{ transform: `translateX(${(frame / fps) * pxPerSecond}px)` }}
    >
      <div className="absolute -left-[5px] top-0 size-[11px] rounded-b-sm bg-destructive [clip-path:polygon(0_0,100%_0,50%_100%)]" />
    </div>
  );
}

/** "0:03.2 / 0:11.3", following the player. */
export function TimeReadout({ playerRef, fps, totalSeconds }: { playerRef: RefObject<PlayerRef | null>; fps: number; totalSeconds: number }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onFrame = (event: { detail: { frame: number } }) => setFrame(event.detail.frame);
    player.addEventListener("frameupdate", onFrame);
    player.addEventListener("seeked", onFrame);
    return () => {
      player.removeEventListener("frameupdate", onFrame);
      player.removeEventListener("seeked", onFrame);
    };
  }, [playerRef]);
  return (
    <span className="font-mono text-[11px] text-muted-foreground">
      {formatTime(frame / fps)} / {formatTime(totalSeconds)}
    </span>
  );
}
