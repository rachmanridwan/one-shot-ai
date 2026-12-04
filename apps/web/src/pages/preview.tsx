import {
  CAPTION_STYLES,
  type CaptionStyle,
  type VideoProps,
} from "@cg/shared";
import { VideoPlayer, demoVideoProps, demoVideoPropsWide } from "@cg/video";
import { Film, Maximize2 } from "lucide-react";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Separator } from "@/components/ui/feedback";
import { cn } from "@/lib/utils";

/**
 * Step 11's preview surface, stood up early.
 *
 * This is the real `@remotion/player` rendering the real composition — the same
 * React tree the worker exports. Anything wrong here is wrong in the MP4.
 */
export function PreviewPage() {
  const [wide, setWide] = useState(false);
  const [safeArea, setSafeArea] = useState(false);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>("karaoke");

  const props: VideoProps = useMemo(
    () => ({
      ...(wide ? demoVideoPropsWide : demoVideoProps),
      showSafeArea: safeArea,
      theme: { ...(wide ? demoVideoPropsWide : demoVideoProps).theme, captionStyle },
    }),
    [wide, safeArea, captionStyle],
  );

  const totalSeconds = props.scenes.reduce(
    (sum, scene) => sum + scene.durationInSeconds,
    0,
  );

  return (
    <>
      <PageHeader
        title="Preview"
        description="The Remotion Player, on the demo composition. The worker renders this exact component to MP4."
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card className="flex flex-col self-start">
          <div className="grid flex-1 place-items-center bg-black/90 p-4">
            <div
              className="w-full"
              style={{ maxWidth: wide ? "100%" : "min(100%, 340px)" }}
            >
              <VideoPlayer
                inputProps={props}
                style={{ width: "100%" }}
                loop
              />
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Maximize2 className="size-3.5 text-muted-foreground" />
                Composition
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Toggle
                label="Aspect"
                options={[
                  { value: "9:16", active: !wide, onClick: () => setWide(false) },
                  { value: "16:9", active: wide, onClick: () => setWide(true) },
                ]}
              />

              <Toggle
                label="Captions"
                options={CAPTION_STYLES.map((style) => ({
                  value: style,
                  active: captionStyle === style,
                  onClick: () => setCaptionStyle(style),
                }))}
              />

              <Toggle
                label="Safe area"
                options={[
                  { value: "off", active: !safeArea, onClick: () => setSafeArea(false) },
                  { value: "on", active: safeArea, onClick: () => setSafeArea(true) },
                ]}
              />

              <Separator />

              <dl className="space-y-1.5 font-mono text-[11px]">
                <Row label="frame" value={`${props.format.width}×${props.format.height}`} />
                <Row label="fps" value={String(props.format.fps)} />
                <Row label="scenes" value={String(props.scenes.length)} />
                <Row label="duration" value={`${totalSeconds.toFixed(1)}s`} />
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Film className="size-3.5 text-muted-foreground" />
                Scenes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {props.scenes.map((scene, index) => (
                <div
                  key={scene.id}
                  className="rounded-md border border-border p-2.5 text-xs"
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-mono text-muted-foreground">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <Badge tone="muted">{scene.durationInSeconds.toFixed(1)}s</Badge>
                  </div>
                  <p className="leading-snug text-foreground/90">{scene.narration}</p>
                  {scene.onScreenText ? (
                    <p className="mt-1 text-[10px] uppercase tracking-wide text-primary">
                      {scene.onScreenText}
                    </p>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function Toggle({
  label,
  options,
}: {
  label: string;
  options: { value: string; active: boolean; onClick: () => void }[];
}) {
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className="flex gap-1.5">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={option.onClick}
            className={cn(
              "flex-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
              option.active
                ? "border-primary bg-primary-soft text-primary"
                : "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {option.value}
          </button>
        ))}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
