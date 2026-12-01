import { STYLE_PRESETS } from "@cg/shared";
import { isNull } from "drizzle-orm";
import { db } from "../db/client";
import { presets, projects } from "../db/schema";
import { createLogger } from "../logger";

const log = createLogger("presets");

/**
 * Seeds the built-in style presets.
 *
 * Idempotent and idempotent-on-change: editing a preset in code updates the row,
 * so the single source of truth for how a style looks stays in
 * `packages/shared/src/presets.ts` rather than drifting into the database.
 */
export async function ensurePresets(): Promise<void> {
  for (const preset of STYLE_PRESETS) {
    const values = {
      id: preset.id,
      name: preset.name,
      isDefault: preset.id === STYLE_PRESETS[0]!.id,
      style: preset.theme as never,
      voice: {} as never,
      captions: { captionStyle: preset.theme.captionStyle } as never,
      musicMood: preset.musicMood,
      tone: preset.tone,
    };

    await db
      .insert(presets)
      .values(values)
      .onConflictDoUpdate({
        target: presets.id,
        set: {
          name: values.name,
          style: values.style,
          captions: values.captions,
          musicMood: values.musicMood,
          tone: values.tone,
        },
      });
  }

  log.info(`seeded ${STYLE_PRESETS.length} style presets`);

  // Backfill projects created before presets existed.
  await db
    .update(projects)
    .set({ presetId: STYLE_PRESETS[0]!.id })
    .where(isNull(projects.presetId));
}
