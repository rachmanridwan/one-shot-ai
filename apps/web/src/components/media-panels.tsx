import {
  STYLE_PRESETS,
  WORDS_PER_SECOND,
  measureWordsPerSecond,
  type Asset,
  type Scene,
  type Workspace,
} from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { VideoPlayer } from "@cg/video";
import {
  Check,
  Film,
  Loader2,
  Music2,
  Play,
  RefreshCw,
  Volume2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useJobRunner } from "@/components/use-job";
import { useQuote } from "@/components/use-quote";
import { EmptyHint, GenerateBar } from "@/components/step-panels";
import { VoicePicker } from "@/components/voice-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Progress, Separator } from "@/components/ui/feedback";
import { api } from "@/lib/api";
import { cn, formatUsd } from "@/lib/utils";

/** Panels for steps 7–11: style, voice, visuals, music, export. */

function scenesWith(workspace: Workspace, kind: Asset["kind"]) {
  const map = new Map<string, Asset[]>();
  for (const asset of workspace.assets) {
    if (asset.kind !== kind || !asset.sceneId) continue;
    const list = map.get(asset.sceneId) ?? [];
    list.push(asset);
    map.set(asset.sceneId, list);
  }
  return map;
}

// --- Step 7 ---------------------------------------------------------------

export function StylePanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);

  async function apply(presetId: string) {
    setPending(presetId);
    try {
      const next = await api.applyPreset(projectId, presetId);
      queryClient.setQueryData(["workspace", projectId], next);
      void queryClient.invalidateQueries({ queryKey: ["video-props", projectId] });
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        The style preset sets the palette, caption treatment and music mood used by
        the composition. Changing it re-skins the preview without regenerating media.
      </p>
      {STYLE_PRESETS.map((preset) => {
        const active = workspace.project.presetId === preset.id;
        return (
          <button
            key={preset.id}
            type="button"
            onClick={() => void apply(preset.id)}
            disabled={pending !== null}
            className={cn(
              "w-full rounded-lg border p-3 text-left transition-colors",
              active ? "border-primary bg-primary-soft" : "border-border hover:bg-accent",
            )}
          >
            <div className="flex items-start gap-3">
              <div
                className="mt-0.5 flex size-10 shrink-0 flex-col justify-between overflow-hidden rounded-md border border-border p-1"
                style={{ background: preset.theme.background }}
                aria-hidden
              >
                <span
                  className="h-1 w-3/5 rounded-full"
                  style={{ background: preset.theme.foreground, opacity: 0.9 }}
                />
                <span
                  className="h-1.5 w-full rounded-full"
                  style={{ background: preset.theme.accent }}
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{preset.name}</span>
                  {active ? (
                    <Badge tone="primary">
                      <Check className="size-2.5" /> active
                    </Badge>
                  ) : null}
                  {pending === preset.id ? (
                    <Loader2 className="size-3 animate-spin text-muted-foreground" />
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {preset.description}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge tone="muted">{preset.theme.captionStyle}</Badge>
                  <Badge tone="muted">{preset.musicMood}</Badge>
                  <Badge tone="muted">{preset.tone}</Badge>
                </div>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

// --- Step 8 ---------------------------------------------------------------

/**
 * Says plainly when the voice step is on PLACEHOLDER beeps. Choosing a narrator
 * does nothing while the app is set to the placeholder voice, and nothing used to
 * tell you, so you got beeps and no explanation. One click switches to the real voice.
 */
function VoiceProviderNotice({ narrator }: { narrator: string | null }) {
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["settings", "voice"], queryFn: () => api.voiceSettings() });
  const switchOn = useMutation({
    mutationFn: () => {
      if (!current.data) throw new Error("settings not loaded");
      return api.saveVoiceSettings({ ...current.data.settings, provider: "elevenlabs" });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", "voice"] }),
  });

  const data = current.data;
  if (!data || data.settings.provider === "elevenlabs") return null;

  // About 900 characters of narration in a 60-second video.
  const perVideo = (900 / 1000) * data.settings.usdPer1kCredits * data.settings.creditFactor;

  return (
    <Card className="border-warning/30 bg-warning-soft">
      <CardContent className="space-y-2 pt-5">
        <p className="text-sm font-medium text-warning">
          The voice is set to placeholder beeps
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          While this is on, pressing Generate makes plain beeps
          {narrator ? <> and ignores your chosen narrator (<strong>{narrator}</strong>)</> : null}.
          Switch to the real voice to hear an actual narrator. It uses your ElevenLabs
          credits, roughly <strong>${perVideo.toFixed(2)}</strong> for a 60-second video.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={!data.keySet || switchOn.isPending} onClick={() => switchOn.mutate()}>
            {switchOn.isPending ? <Loader2 className="animate-spin" /> : null}
            Use the real voice (ElevenLabs)
          </Button>
          {!data.keySet ? (
            <span className="text-[11px] text-destructive">
              ELEVENLABS_API_KEY is missing from .env. Add it and restart the app first.
            </span>
          ) : null}
          {switchOn.error ? (
            <span className="text-[11px] text-destructive">{(switchOn.error as Error).message}</span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

export function VoicePanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const runner = useJobRunner(projectId);
  const price = useQuote(projectId, "voice");
  const byScene = scenesWith(workspace, "voice");
  const totalActual = workspace.scenes.reduce(
    (sum, scene) => sum + (scene.actualSeconds ?? 0),
    0,
  );
  // The audio actually in use for a scene, and whether it is placeholder beeps.
  const chosenAudio = (sceneId: string) => {
    const options = byScene.get(sceneId) ?? [];
    return options.find((asset) => asset.isSelected) ?? options[0];
  };
  const voicedScenes = workspace.scenes.filter((scene) => scene.actualSeconds && chosenAudio(scene.id));
  const placeholderScenes = voicedScenes.filter((scene) => chosenAudio(scene.id)?.provider === "mock");
  // Speaking speed is only meaningful for a REAL voice; beeps say nothing about it.
  const measured = measureWordsPerSecond(
    voicedScenes.filter((scene) => chosenAudio(scene.id)?.provider !== "mock"),
  );
  // How far the voice is from what the script was written for. Over ~10% off,
  // the video will miss its target length.
  const speedGap = measured
    ? (measured.wordsPerSecond - WORDS_PER_SECOND) / WORDS_PER_SECOND
    : null;

  return (
    <div className="space-y-4">
      <VoicePicker project={workspace.project} />
      <VoiceProviderNotice narrator={workspace.project.voiceName} />

      <GenerateBar
        label="One narration track per scene. The real audio length replaces the estimate."
        running={runner.running}
        job={runner.job}
        error={runner.error}
        onRun={() => void runner.run((confirm) => api.generateVoice(projectId, {}, confirm))}
        priceUsd={price}
        disabled={workspace.scenes.length === 0}
      />

      {totalActual > 0 ? (
        <Card>
          <CardContent className="space-y-1 pt-5">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-muted-foreground">
                {placeholderScenes.length === voicedScenes.length ? "Placeholder audio length" : "Real audio length"}
              </span>
              <span className="font-mono">{totalActual.toFixed(1)}s</span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              The composition times itself against this, not against the script
              estimate.
            </p>
            {placeholderScenes.length > 0 ? (
              <p className="pt-2 text-[11px] text-warning">
                {placeholderScenes.length === voicedScenes.length
                  ? "All of this audio is placeholder beeps, not a real voice."
                  : `${placeholderScenes.length} scene${placeholderScenes.length === 1 ? " is" : "s are"} placeholder beeps, not a real voice.`}{" "}
                Switch to the real voice above, then press Regenerate.
              </p>
            ) : null}
            {measured ? (
              <>
                <div className="flex items-baseline justify-between pt-2 text-xs">
                  <span className="text-muted-foreground">
                    Measured speaking speed
                  </span>
                  <span className="font-mono">
                    {measured.wordsPerSecond.toFixed(2)} words/s
                  </span>
                </div>
                <p
                  className={cn(
                    "text-[11px]",
                    speedGap !== null && Math.abs(speedGap) > 0.1
                      ? "text-warning"
                      : "text-muted-foreground",
                  )}
                >
                  Scripts are planned at {WORDS_PER_SECOND} words/s (
                  {speedGap !== null
                    ? `${speedGap >= 0 ? "+" : ""}${(speedGap * 100).toFixed(0)}%`
                    : ""}
                  ). Based on {measured.scenes} voiced scene
                  {measured.scenes === 1 ? "" : "s"}.
                  {speedGap !== null && Math.abs(speedGap) > 0.1
                    ? ` This voice is ${Math.abs(speedGap * 100).toFixed(0)}% ${speedGap > 0 ? "faster" : "slower"} than the plan, so the finished video will come out about ${Math.abs(speedGap * 100).toFixed(0)}% ${speedGap > 0 ? "shorter" : "longer"} than the target. The planning speed is set in the app's code (WORDS_PER_SECOND) and needs updating for this voice.`
                    : ""}
                </p>
              </>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="space-y-2">
        {workspace.scenes.map((scene, index) => (
          <VoiceRow
            key={scene.id}
            projectId={projectId}
            scene={scene}
            index={index}
            assets={byScene.get(scene.id) ?? []}
          />
        ))}
      </div>
    </div>
  );
}

function VoiceRow({
  projectId,
  scene,
  index,
  assets,
}: {
  projectId: string;
  scene: Scene;
  index: number;
  assets: Asset[];
}) {
  const queryClient = useQueryClient();
  const selected = assets.find((asset) => asset.isSelected) ?? assets[0];
  const drift =
    scene.actualSeconds && scene.estSeconds
      ? scene.actualSeconds - scene.estSeconds
      : null;

  return (
    <Card>
      <CardContent className="space-y-2 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              {String(index + 1).padStart(2, "0")}
            </span>
            <Badge tone="muted">est {scene.estSeconds.toFixed(1)}s</Badge>
            {scene.actualSeconds ? (
              <Badge tone={selected?.provider === "mock" ? "warning" : drift && Math.abs(drift) > 1.5 ? "warning" : "success"}>
                {selected?.provider === "mock" ? "placeholder beeps" : `real ${scene.actualSeconds.toFixed(1)}s`}
              </Badge>
            ) : (
              <Badge tone="muted">not voiced</Badge>
            )}
          </div>
          <div className="flex gap-1">
            {assets.length > 1
              ? assets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={async () => {
                      const next = await api.selectAsset(projectId, asset.id);
                      queryClient.setQueryData(["workspace", projectId], next);
                    }}
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[10px]",
                      asset.isSelected
                        ? "border-primary bg-primary-soft text-primary"
                        : "border-border text-muted-foreground",
                    )}
                  >
                    v{asset.version}
                  </button>
                ))
              : null}
          </div>
        </div>

        <p className="text-xs leading-snug text-foreground/85">{scene.narration}</p>

        {selected?.url ? (
          <audio src={selected.url} controls className="h-8 w-full" preload="none" />
        ) : null}
      </CardContent>
    </Card>
  );
}

// --- Step 9 ---------------------------------------------------------------

/**
 * Says plainly when the Visuals step is on PLACEHOLDER art, the same way the voice
 * step warns about beeps. One click switches to real pictures.
 */
function PictureProviderNotice({ sceneCount }: { sceneCount: number }) {
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["settings", "images"], queryFn: () => api.imageSettings() });
  const switchOn = useMutation({
    mutationFn: () => {
      if (!current.data) throw new Error("settings not loaded");
      return api.saveImageSettings({ ...current.data.settings, provider: "fal" });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", "images"] }),
  });

  const data = current.data;
  if (!data || data.settings.provider === "fal") return null;

  const s = data.settings;
  const price = s.tier === "final" ? s.finalUsdPerMegapixel : s.draftUsdPerMegapixel;
  // 1080x1920 is about 2.07 megapixels; 2 choices per scene by default.
  const estimate = price * ((1080 * 1920) / 1_000_000) * 2 * Math.max(sceneCount, 1);

  return (
    <Card className="border-warning/30 bg-warning-soft">
      <CardContent className="space-y-2 pt-5">
        <p className="text-sm font-medium text-warning">Pictures are set to placeholder art</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          While this is on, Generate draws flat placeholder graphics, not real pictures. Switch to
          real pictures (fal) to get the actual images. It charges your fal balance, roughly{" "}
          <strong>${estimate.toFixed(2)}</strong> for 2 choices on each of this project's{" "}
          {sceneCount} scenes.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={!data.keySet || switchOn.isPending} onClick={() => switchOn.mutate()}>
            {switchOn.isPending ? <Loader2 className="animate-spin" /> : null}
            Use real pictures (fal)
          </Button>
          {!data.keySet ? (
            <span className="text-[11px] text-destructive">
              FAL_KEY is missing from .env. Add it and restart the app first.
            </span>
          ) : null}
          {switchOn.error ? (
            <span className="text-[11px] text-destructive">{(switchOn.error as Error).message}</span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

export function VisualsPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const runner = useJobRunner(projectId);
  const queryClient = useQueryClient();
  const byScene = scenesWith(workspace, "image");
  const clipsByScene = scenesWith(workspace, "video");
  const [variants, setVariants] = useState(2);
  const visualsPrice = useQuote(projectId, "visuals", variants);
  const motionPrice = useQuote(projectId, "motion");
  const selectedCount = workspace.assets.filter(
    (asset) => asset.kind === "image" && asset.isSelected,
  ).length;
  const clipCount = workspace.assets.filter(
    (asset) => asset.kind === "video" && asset.isSelected,
  ).length;

  return (
    <div className="space-y-4">
      <PictureProviderNotice sceneCount={workspace.scenes.length} />
      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Film className="size-3.5 text-primary" />
              {selectedCount}/{workspace.scenes.length} scenes have a visual
            </div>
            <div className="flex items-center gap-2">
              <div className="flex gap-1">
                {[1, 2, 3].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setVariants(count)}
                    className={cn(
                      "rounded border px-2 py-1 text-[10px]",
                      variants === count
                        ? "border-primary bg-primary-soft text-primary"
                        : "border-border text-muted-foreground",
                    )}
                  >
                    {count}×
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                disabled={runner.running || workspace.scenes.length === 0}
                onClick={() =>
                  void runner.run((confirm) =>
                    api.generateVisuals(projectId, { variants }, confirm),
                  )
                }
              >
                {runner.running ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                {runner.running ? "Generating…" : "Generate"}
                {!runner.running && visualsPrice !== undefined && visualsPrice > 0 ? (
                  <span className="font-mono text-[11px] opacity-80">· {formatUsd(visualsPrice)}</span>
                ) : null}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={runner.running || selectedCount === 0}
                title="Animate each scene's chosen still into a short clip (requires VIDEO_MOTION=higgsfield)"
                onClick={() => void runner.run((confirm) => api.generateMotion(projectId, {}, confirm))}
              >
                <Film />
                {clipCount > 0 ? `${clipCount} clips` : "Motion"}
                {motionPrice !== undefined && motionPrice > 0 ? (
                  <span className="font-mono text-[11px] opacity-80">· {formatUsd(motionPrice)}</span>
                ) : null}
              </Button>
            </div>
          </div>
          {runner.running || runner.job?.status === "failed" ? (
            <div className="space-y-1.5">
              <Progress value={runner.job?.progress ?? 0} />
              {runner.job?.status === "failed" ? (
                <p className="text-[11px] text-destructive">{runner.job.error}</p>
              ) : null}
            </div>
          ) : null}
          {runner.error ? (
            <p className="text-[11px] text-destructive">{runner.error}</p>
          ) : null}
        </CardContent>
      </Card>

      <div className="space-y-2">
        {workspace.scenes.map((scene, index) => {
          const candidates = byScene.get(scene.id) ?? [];
          return (
            <Card key={scene.id}>
              <CardContent className="space-y-2 pt-4">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="line-clamp-1 text-[11px] text-muted-foreground">
                    {scene.visualDesc || scene.narration}
                  </span>
                  {(clipsByScene.get(scene.id)?.length ?? 0) > 0 ? (
                    <Badge tone="success">motion</Badge>
                  ) : null}
                </div>

                {candidates.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground/70">No visual yet.</p>
                ) : (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {candidates.map((asset) => (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={async () => {
                          const next = await api.selectAsset(projectId, asset.id);
                          queryClient.setQueryData(["workspace", projectId], next);
                        }}
                        className={cn(
                          "relative h-28 w-16 shrink-0 overflow-hidden rounded border bg-secondary transition-colors",
                          asset.isSelected
                            ? "border-primary"
                            : "border-border hover:border-muted-foreground",
                        )}
                      >
                        {asset.url ? (
                          <img
                            src={asset.url}
                            alt=""
                            className="size-full object-cover"
                            loading="lazy"
                          />
                        ) : null}
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 font-mono text-[9px] text-white">
                          v{asset.version}
                        </span>
                        {asset.isSelected ? (
                          <span className="absolute left-0.5 top-0.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground">
                            <Check className="size-2.5" strokeWidth={3} />
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

// --- Step 10 --------------------------------------------------------------

export function MusicPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const runner = useJobRunner(projectId);
  const price = useQuote(projectId, "music");
  const queryClient = useQueryClient();
  const music = workspace.assets.filter((asset) => asset.kind === "music");
  const selected = music.find((asset) => asset.isSelected) ?? music[0];
  const [volume, setVolume] = useState(workspace.musicVolume);

  useEffect(() => setVolume(workspace.musicVolume), [workspace.musicVolume]);

  async function commitVolume(next: number) {
    const updated = await api.setMusicVolume(projectId, next);
    queryClient.setQueryData(["workspace", projectId], updated);
    void queryClient.invalidateQueries({ queryKey: ["video-props", projectId] });
  }

  return (
    <div className="space-y-4">
      <GenerateBar
        label="A music bed under the whole timeline. The composition ducks it under narration."
        running={runner.running}
        job={runner.job}
        error={runner.error}
        onRun={() => void runner.run((confirm) => api.generateMusic(projectId, {}, confirm))}
        priceUsd={price}
      />

      {!selected ? (
        <EmptyHint>No music bed yet.</EmptyHint>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Music2 className="size-3.5 text-muted-foreground" />
              Bed
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="muted">
                {((selected.durationMs ?? 0) / 1000).toFixed(1)}s
              </Badge>
              <Badge tone="muted">v{selected.version}</Badge>
              <Badge tone="muted">{String(selected.meta.mood ?? "ambient")}</Badge>
            </div>
            {selected.url ? (
              <audio src={selected.url} controls className="h-8 w-full" preload="none" />
            ) : null}
            <Separator />
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Volume2 className="size-3" /> Mix level
                </span>
                <span className="font-mono">{(volume * 100).toFixed(0)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(volume * 100)}
                onChange={(event) => setVolume(Number(event.target.value) / 100)}
                onPointerUp={() => void commitVolume(volume)}
                onKeyUp={() => void commitVolume(volume)}
                className="w-full accent-[var(--primary)]"
              />
            </div>
          </CardContent>
        </Card>
      )}

      <div className="space-y-1">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Captions
        </div>
        <p className="text-[11px] text-muted-foreground">
          Caption style comes from the step 7 preset — currently{" "}
          <span className="text-foreground">{workspace.project.presetId ? "set by preset" : "default"}</span>.
          Word timings come from the voice takes.
        </p>
      </div>
    </div>
  );
}

// --- Step 11 --------------------------------------------------------------

export function RenderPanel({
  projectId,
  workspace,
}: {
  projectId: string;
  workspace: Workspace;
}) {
  const runner = useJobRunner(projectId);
  const props = useQuery({
    queryKey: ["video-props", projectId],
    queryFn: () => api.videoProps(projectId),
    retry: false,
  });

  const voiced = workspace.scenes.filter((scene) => scene.actualSeconds).length;
  const output = runner.job?.output as
    | { url?: string; bytes?: number; durationInSeconds?: number }
    | null;
  const videoUrl = runner.job?.status === "completed" ? (output?.url ?? null) : null;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={voiced === workspace.scenes.length ? "success" : "warning"}>
                {voiced}/{workspace.scenes.length} voiced
              </Badge>
              <Badge tone="muted">
                {props.data
                  ? `${props.data.videoProps.scenes.length} scenes · ${props.data.videoProps.scenes
                      .reduce((sum, scene) => sum + scene.durationInSeconds, 0)
                      .toFixed(1)}s`
                  : "no props"}
              </Badge>
            </div>
            <Button
              size="sm"
              disabled={runner.running || !props.data}
              onClick={() => void runner.run(() => api.renderProject(projectId))}
            >
              {runner.running ? <Loader2 className="animate-spin" /> : <Play />}
              {runner.running ? "Rendering…" : "Render MP4"}
            </Button>
          </div>

          {runner.running || runner.job?.status === "failed" ? (
            <div className="space-y-1.5">
              <Progress value={runner.job?.progress ?? 0} />
              {runner.job?.status === "failed" ? (
                <p className="text-[11px] text-destructive">{runner.job.error}</p>
              ) : null}
            </div>
          ) : null}

          {runner.error ? (
            <p className="text-[11px] text-destructive">{runner.error}</p>
          ) : null}

          {props.error ? (
            <p className="text-[11px] text-destructive">
              {(props.error as Error).message}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {props.data ? (
        <Card className="overflow-hidden">
          <div className="grid place-items-center bg-black/90 p-3">
            <div className="w-full" style={{ maxWidth: "min(100%, 300px)" }}>
              <VideoPlayer inputProps={props.data.videoProps} loop />
            </div>
          </div>
        </Card>
      ) : null}

      {videoUrl ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Export</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <video
              src={videoUrl}
              controls
              className="max-h-[520px] w-auto rounded-lg border border-border bg-black"
            />
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="success">{(output?.durationInSeconds ?? 0).toFixed(1)}s</Badge>
              <Badge tone="muted">
                {(((output?.bytes ?? 0) / 1024 / 1024) || 0).toFixed(1)} MB
              </Badge>
              <a
                href={videoUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-primary underline underline-offset-2"
              >
                open
              </a>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
