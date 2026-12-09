import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_VISUAL_STYLE,
  type CaptionStylePayload,
  type ContentTypePayload,
  type VisualStylePayload,
} from "@cg/shared";
import { VideoThumbnail, styleSampleProps } from "@cg/video";
import { Mic, Quote } from "lucide-react";
import { useMemo } from "react";
import { cn } from "@/lib/utils";

/**
 * What a style looks, reads or sounds like, shown instead of described.
 *
 * Looks and captions are drawn by the real composition (one frame of what the export would
 * show), so a preview here is not an approximation.
 */

/** One frame of a sample video in this look. Bad values, mid-typing, fall back to the default. */
export function LookPreview({
  theme = DEFAULT_VISUAL_STYLE.theme,
  caption = DEFAULT_CAPTION_STYLE,
  imageUrl = null,
  className,
}: {
  theme?: VisualStylePayload["theme"];
  caption?: CaptionStylePayload;
  /** A real picture to show behind the text, such as a style's own sample picture. */
  imageUrl?: string | null;
  className?: string;
}) {
  const props = useMemo(() => {
    const scale = Number.isFinite(caption.scale) ? Math.min(0.12, Math.max(0.02, caption.scale)) : DEFAULT_CAPTION_STYLE.scale;
    try {
      return styleSampleProps(
        {
          fontFamily: theme.fontFamily.trim() || "Inter",
          background: theme.background,
          foreground: theme.foreground,
          accent: theme.accent,
          captionStyle: caption.style,
          captionScale: scale,
        },
        imageUrl,
      );
    } catch {
      return null;
    }
  }, [theme.fontFamily, theme.background, theme.foreground, theme.accent, caption.style, caption.scale, imageUrl]);

  return (
    <div className={cn("overflow-hidden rounded-md bg-black", className)}>
      {props ? <VideoThumbnail inputProps={props} /> : <div className="aspect-[9/16]" />}
    </div>
  );
}

/** The parts of a video as one bar, each part as wide as its share of the time. */
export function BeatsPreview({ payload }: { payload: ContentTypePayload }) {
  const tints = ["bg-primary", "bg-primary/75", "bg-primary/55", "bg-primary/40", "bg-primary/30", "bg-primary/20", "bg-primary/15", "bg-primary/10"];
  return (
    <div className="space-y-2">
      <div className="flex h-3 gap-0.5" aria-hidden>
        {payload.beats.map((beat, index) => (
          <span key={beat.name} className={cn("rounded-sm", tints[index] ?? "bg-primary/10")} style={{ flexGrow: beat.share, flexBasis: 0 }} />
        ))}
      </div>
      <p className="line-clamp-2 text-[11px] leading-snug text-secondary-foreground">
        {payload.beats.map((beat) => `${beat.name} ${Math.round(beat.share)}%`).join(" · ")}
      </p>
      <div className="flex flex-wrap gap-1">
        {payload.skipHook ? <Chip>no hook step</Chip> : null}
        {payload.inputs.length > 0 ? <Chip>{payload.inputs.length} extra {payload.inputs.length === 1 ? "detail" : "details"}</Chip> : null}
        <Chip>scored on {payload.reviewCriteria.length}</Chip>
      </div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-sm bg-secondary px-1.5 py-px text-[11px] text-muted-foreground">{children}</span>;
}

/** The instruction the writer follows, as a quotation. */
export function TonePreview({ instruction }: { instruction: string }) {
  return (
    <div className="flex gap-2">
      <Quote className="mt-0.5 size-4 shrink-0 text-primary/60" strokeWidth={2} />
      <p className="line-clamp-4 text-xs italic leading-relaxed text-secondary-foreground">{instruction}</p>
    </div>
  );
}

/** The mood asked of the music, with a fixed pattern of bars drawn from the word itself. */
export function MoodPreview({ mood }: { mood: string }) {
  const bars = useMemo(() => {
    let seed = 7;
    for (const char of mood) seed = (seed * 31 + char.charCodeAt(0)) % 9973;
    return Array.from({ length: 18 }, (_, index) => {
      seed = (seed * 48271 + index) % 2147483647;
      return 22 + (seed % 78);
    });
  }, [mood]);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 text-sm font-medium">
        <Mic className="size-3.5 text-primary/70" />
        <span className="line-clamp-1">{mood || "—"}</span>
      </div>
      <div className="flex h-8 items-end gap-0.5" aria-hidden>
        {bars.map((height, index) => (
          <span key={index} className="flex-1 rounded-sm bg-primary/35" style={{ height: `${height}%` }} />
        ))}
      </div>
    </div>
  );
}
