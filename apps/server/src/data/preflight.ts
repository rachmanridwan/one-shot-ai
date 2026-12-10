import {
  findBalanceShortfalls,
  voiceJobInputSchema,
  type BalanceWarning,
  type JobType,
  scenesInUse,
} from "@cg/shared";
import { getVoiceSettings } from "../config";
import { fetchElevenLabsQuota, fetchFalBalance } from "../providers/usage-live";
import { loadWorkspace } from "./workspace";

/**
 * A courtesy check before a paid click: does the provider's own account have enough
 * left for this job? Uses the same cached live numbers as the Spend page, so it adds no
 * calls of its own most of the time, and never blocks on missing or unreadable numbers.
 *
 * Only voice and pictures are checked; they are the two prepaid or capped accounts.
 */
export async function preflightWarnings(
  projectId: string | null,
  type: JobType,
  data: unknown,
  quoteUsd: number,
): Promise<BalanceWarning[]> {
  if (quoteUsd <= 0 || (type !== "tts" && type !== "image")) return [];

  if (type === "image") {
    return findBalanceShortfalls({
      type,
      voiceCredits: 0,
      quoteUsd,
      elevenlabs: null,
      fal: await fetchFalBalance(),
    });
  }

  if (!projectId) return [];
  const workspace = await loadWorkspace(projectId);
  if (!workspace) return [];
  const input = voiceJobInputSchema.parse(data ?? {});
  const chosen = input.sceneIds ? new Set(input.sceneIds) : null;
  const characters = scenesInUse(workspace.scenes, workspace.removedSceneIds)
    .filter((scene) => (chosen ? chosen.has(scene.id) : true))
    .reduce((sum, scene) => sum + scene.narration.length, 0);
  const { settings } = await getVoiceSettings();

  return findBalanceShortfalls({
    type,
    voiceCredits: characters * settings.creditFactor,
    quoteUsd,
    elevenlabs: await fetchElevenLabsQuota(),
    fal: null,
  });
}
