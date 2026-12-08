import type {
  Angle,
  Asset,
  Hook,
  Packaging,
  Project,
  Review,
  Scene,
} from "@cg/shared";
import type {
  AngleRow,
  AssetRow,
  HookRow,
  PackagingRow,
  ProjectRow,
  ReviewRow,
  SceneRow,
} from "../db/schema";

/**
 * Row → wire mapping lives in one place so the database's shape (Date objects,
 * snake_case columns, jsonb) never leaks into an API response or the SPA.
 */

export function toWireProject(row: ProjectRow): Project {
  return {
    id: row.id,
    topic: row.topic,
    notes: row.notes,
    goal: row.goal,
    durationFormat: row.durationFormat,
    platform: row.platform,
    aspectRatio: row.aspectRatio,
    language: row.language,
    mode: row.mode,
    contentTypeId: row.contentTypeId,
    visualStyleId: row.visualStyleId,
    toneId: row.toneId,
    captionStyleId: row.captionStyleId,
    musicMoodId: row.musicMoodId,
    contentInputs: row.contentInputs ?? {},
    dialogue: row.dialogue ?? "",
    workflowId: row.workflowId ?? null,
    pipeline: row.pipeline ?? "narrated",
    voiceId: row.voiceId,
    voiceName: row.voiceName,
    status: row.status,
    staleFlags: row.staleFlags ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toWireAngle(row: AngleRow): Angle {
  return {
    id: row.id,
    projectId: row.projectId,
    text: row.text,
    rationale: row.rationale,
    isSelected: row.isSelected,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toWireHook(row: HookRow): Hook {
  return {
    id: row.id,
    projectId: row.projectId,
    angleId: row.angleId,
    spokenLine: row.spokenLine,
    visualIdea: row.visualIdea,
    onScreenText: row.onScreenText,
    isSelected: row.isSelected,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toWireScene(row: SceneRow): Scene {
  return {
    id: row.id,
    projectId: row.projectId,
    chapterId: row.chapterId,
    order: row.order,
    narration: row.narration,
    visualDesc: row.visualDesc,
    onScreenText: row.onScreenText,
    visualType: row.visualType,
    beat: row.beat,
    estSeconds: row.estSeconds,
    clipPrompt: row.clipPrompt ?? "",
    clipSeconds: row.clipSeconds ?? null,
    actualSeconds: row.actualSeconds,
    staleFlags: row.staleFlags ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toWireReview(row: ReviewRow): Review {
  const scores = row.scores as Review["scores"];
  return {
    id: row.id,
    projectId: row.projectId,
    scores,
    overall: row.overall,
    suggestions: (row.suggestions as Review["suggestions"]) ?? [],
    costEstimateUsd: row.costEstimateUsd,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toWirePackaging(row: PackagingRow): Packaging {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    titleOptions: (row.titleOptions as string[]) ?? [],
    thumbnailConcept: row.thumbnailConcept,
    caption: row.caption,
    hashtags: (row.hashtags as string[]) ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toWireAsset(row: AssetRow, url: string | null = null): Asset {
  return {
    id: row.id,
    projectId: row.projectId,
    sceneId: row.sceneId,
    kind: row.kind,
    storageKey: row.storageKey,
    source: row.source,
    version: row.version,
    isSelected: row.isSelected,
    meta: (row.meta as Asset["meta"]) ?? {},
    durationMs: row.durationMs,
    width: row.width,
    height: row.height,
    provider: row.provider,
    model: row.model,
    url,
    createdAt: row.createdAt.toISOString(),
  };
}
