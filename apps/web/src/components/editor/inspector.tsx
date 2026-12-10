import type { EditOp } from "@cg/shared";
import { AlertTriangle, ArrowLeft, ArrowRight, Scissors, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { formatTime } from "./timeline";
import type { LayoutItem } from "./use-edit";

/**
 * The side panel for the selected piece of the timeline. Everything the timeline can do by
 * dragging (reorder, trim) is also a button or a number here, so the editor never needs a
 * pointer drag, and a keyboard or a touch screen can do all of it.
 */

const MOTION_CHOICES = [
  { value: "auto", label: "Automatic" },
  { value: "none", label: "None" },
  { value: "zoom_in", label: "Slow zoom in" },
  { value: "zoom_out", label: "Slow zoom out" },
  { value: "pan_left", label: "Pan left" },
  { value: "pan_right", label: "Pan right" },
] as const;

/** A number field that only applies what was typed when it is finished, not on every keystroke. */
function NumberField({
  label,
  value,
  min,
  max,
  step = 0.1,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (next: number) => void;
}) {
  const [text, setText] = useState(value.toFixed(2));
  useEffect(() => setText(value.toFixed(2)), [value]);

  const commit = () => {
    const next = Number(text);
    if (!Number.isFinite(next)) return setText(value.toFixed(2));
    const clamped = Math.min(Math.max(next, min), max);
    setText(clamped.toFixed(2));
    if (Math.abs(clamped - value) > 0.004) onCommit(clamped);
  };

  return (
    <div className="space-y-1">
      <Label className="text-[11px] text-muted-foreground">{label}</Label>
      <Input
        type="number"
        inputMode="decimal"
        value={text}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
        className="font-mono"
      />
    </div>
  );
}

export function Inspector({
  entry,
  count,
  playheadSeconds,
  hasStill,
  onApply,
}: {
  entry: LayoutItem | null;
  count: number;
  playheadSeconds: () => number;
  /** Camera moves only apply to a scene shown as a picture. */
  hasStill: boolean;
  onApply: (ops: EditOp[]) => void;
}) {
  const [text, setText] = useState("");
  const item = entry?.item;
  const shownText = entry?.scene.onScreenText ?? "";
  useEffect(() => setText(shownText), [shownText, item?.id]);

  if (!entry || !item) {
    return (
      <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
        Select a scene on the timeline to trim it, change its text or sound, or move it. Press{" "}
        <kbd className="rounded border border-border bg-secondary px-1 font-mono text-[10px]">S</kbd> to cut the scene
        under the playhead in two.
      </div>
    );
  }

  const id = item.id;
  const kept = entry.mediaEnd - entry.mediaStart;
  const hidden = item.textOverride === null;
  const hasOverride = item.textOverride !== undefined;

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-3.5">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          Scene {String(entry.index + 1).padStart(2, "0")}{" "}
          <span className="font-mono text-[11px] font-normal text-muted-foreground">
            {formatTime(entry.from)} · {entry.duration.toFixed(1)}s
          </span>
        </h3>
      </div>

      {item.needsCheck ? (
        <div className="space-y-2 rounded-md border border-warning/30 bg-warning-soft p-2.5 text-[11px] leading-snug text-warning">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-px size-3.5 shrink-0" />
            <span>This scene&apos;s picture, voice or clip was remade at another length, so its trim was adjusted. Check it still plays as you want.</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => onApply([{ op: "confirm", itemId: id }])}>
            Looks fine
          </Button>
        </div>
      ) : null}

      {entry.scene.narration ? <p className="line-clamp-3 text-xs leading-snug text-muted-foreground">{entry.scene.narration}</p> : null}

      <section className="space-y-2">
        <h4 className="eyebrow">Position</h4>
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" disabled={entry.index === 0} onClick={() => onApply([{ op: "move", itemId: id, toIndex: entry.index - 1 }])}>
            <ArrowLeft /> Earlier
          </Button>
          <Button size="sm" variant="outline" disabled={entry.index >= count - 1} onClick={() => onApply([{ op: "move", itemId: id, toIndex: entry.index + 1 }])}>
            Later <ArrowRight />
          </Button>
        </div>
      </section>

      <section className="space-y-2">
        <h4 className="eyebrow">Trim</h4>
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Starts at (s)" value={entry.mediaStart} min={0} max={Math.max(0, entry.mediaEnd - 0.5)} onCommit={(start) => onApply([{ op: "trim", itemId: id, start }])} />
          <NumberField label="Ends at (s)" value={entry.mediaEnd} min={entry.mediaStart + 0.5} max={entry.baseSeconds} onCommit={(end) => onApply([{ op: "trim", itemId: id, end }])} />
        </div>
        <p className="text-[11px] text-muted-foreground">
          Plays {kept.toFixed(1)} s of this scene&apos;s {entry.baseSeconds.toFixed(1)} s. Nothing is deleted from the media.
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // The playhead is on the whole video; the cut is made in this scene's own media.
              const at = entry.mediaStart + (playheadSeconds() - entry.from);
              onApply([{ op: "split", itemId: id, at }]);
            }}
          >
            <Scissors /> Cut at playhead
          </Button>
          <Button size="sm" variant="ghost" disabled={item.trimStart === 0 && item.trimEnd === null} onClick={() => onApply([{ op: "trim", itemId: id, start: 0, end: null }])}>
            Reset trim
          </Button>
        </div>
      </section>

      <section className="space-y-2">
        <h4 className="eyebrow">Text on screen</h4>
        <Input
          value={hidden ? "" : text}
          disabled={hidden}
          maxLength={200}
          placeholder={hidden ? "Hidden" : "No text"}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            if (!hidden && text !== shownText) onApply([{ op: "setText", itemId: id, text: text.trim() === "" ? null : text }]);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          aria-label="Text on screen"
        />
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={() => onApply([hidden ? { op: "resetText", itemId: id } : { op: "setText", itemId: id, text: null }])}>
            {hidden ? "Show text" : "Hide text"}
          </Button>
          {hasOverride && !hidden ? (
            <Button size="sm" variant="ghost" onClick={() => onApply([{ op: "resetText", itemId: id }])}>
              Use the written text
            </Button>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label className="flex justify-between text-[11px] text-muted-foreground">
            <span>Height on screen</span>
            <span className="font-mono">{Math.round((item.textY ?? 0.13) * 100)}%</span>
          </Label>
          <input
            type="range"
            min={5}
            max={90}
            value={Math.round((item.textY ?? 0.13) * 100)}
            disabled={hidden}
            onChange={(event) => onApply([{ op: "setTextY", itemId: id, y: Number(event.target.value) / 100 }])}
            className="w-full accent-[var(--primary)]"
            aria-label="Height of the text on screen"
          />
        </div>
      </section>

      <section className="space-y-2">
        <h4 className="eyebrow">Sound</h4>
        <div className="space-y-1">
          <Label className="flex justify-between text-[11px] text-muted-foreground">
            <span>Volume of this scene</span>
            <span className="font-mono">{Math.round(item.volume * 100)}%</span>
          </Label>
          <input
            type="range"
            min={0}
            max={200}
            step={5}
            value={Math.round(item.volume * 100)}
            onChange={(event) => onApply([{ op: "setVolume", itemId: id, volume: Number(event.target.value) / 100 }])}
            className="w-full accent-[var(--primary)]"
            aria-label="Volume of this scene"
          />
          <p className="text-[11px] text-muted-foreground">0% mutes it. The music bed is set in the music step.</p>
        </div>
      </section>

      {hasStill ? (
        <section className="space-y-2">
          <h4 className="eyebrow">Camera move</h4>
          <select
            value={item.motion ?? "auto"}
            onChange={(event) => onApply([{ op: "setMotion", itemId: id, motion: event.target.value === "auto" ? null : (event.target.value as never) }])}
            className={cn("h-8 w-full rounded-md border border-input bg-card px-2 text-xs")}
            aria-label="Camera move"
          >
            {MOTION_CHOICES.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </section>
      ) : null}

      <div className="border-t border-border/60 pt-3">
        <Button size="sm" variant="outline" disabled={count <= 1} onClick={() => onApply([{ op: "remove", itemId: id }])}>
          <Trash2 /> Take off the timeline
        </Button>
      </div>
    </div>
  );
}
