import {
  STYLE_PREVIEW_SUBJECT,
  stylePreviewJobInputSchema,
  type MediaJobOutput,
  type Usage,
  visualStylePayloadSchema,
} from "@cg/shared";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getImageSettings } from "../../config";
import { stylePreviewTargets } from "../../data/styles";
import { getUserById } from "../../data/users";
import { db } from "../../db/client";
import { styleOptions } from "../../db/schema";
import { createLogger } from "../../logger";
import { imageProviderFor } from "../../providers";
import { extensionForMime, storage } from "../../storage";
import { BilledFailureError, paidCall } from "../../spend";
import { throwIfCancelled, type HandlerContext } from "../handler";

const log = createLogger("job:style-previews");

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Makes one sample picture per visual style, all of the same neutral subject so the styles can
 * be compared fairly. The prompt is built exactly as a scene's picture is (subject, then the
 * style's art-direction sentence) and goes through the project's picture settings, so the
 * sample looks like what a video in that style gets. Only styles the person may change are
 * touched, and each picture is one paid call under the job's price cap.
 */
export async function stylePreviewHandler({
  dbJobId,
  userId,
  data,
  reportProgress,
}: HandlerContext): Promise<MediaJobOutput> {
  const { stylePreview } = stylePreviewJobInputSchema.parse(data);
  if (!userId) throw new Error("style previews need a signed-in user");
  const user = await getUserById(userId);
  if (!user) throw new Error("user not found");

  const targets = await stylePreviewTargets({ id: user.id, email: user.email, name: user.name, role: user.role }, stylePreview.styleIds ?? undefined);
  if (targets.length === 0) throw new Error("no visual styles that you can change need a preview");

  const { settings: imageConfig } = await getImageSettings();
  const provider = imageProviderFor(imageConfig.provider);
  const usages: Usage[] = [];

  for (const [index, row] of targets.entries()) {
    await throwIfCancelled(dbJobId);
    const parsed = visualStylePayloadSchema.safeParse(row.payload);
    if (!parsed.success) {
      log.warn(`style "${row.name}" does not fit its shape, skipped`);
      continue;
    }
    const request = {
      prompt: `${STYLE_PREVIEW_SUBJECT}. ${parsed.data.imageStyle}`,
      ratio: "9:16" as const,
      index: 1,
      variant: 0,
      seedSalt: dbJobId,
      config: imageConfig,
    };

    const paid = await paidCall({
      capability: "image",
      projectId: null,
      userId,
      jobId: dbJobId,
      discriminator: row.id,
      estimatedUsd: provider.estimateUsd?.(request) ?? 0,
      run: async (idempotencyKey) => {
        const made = await provider.generate(request, { idempotencyKey });
        try {
          const key = `styles/${row.id}/${randomBytes(6).toString("hex")}.${extensionForMime(made.mimeType, "png")}`;
          await storage.put(key, made.image, { contentType: made.mimeType });
          const previous = row.previewKey;
          await db.update(styleOptions).set({ previewKey: key, updatedAt: new Date() }).where(eq(styleOptions.id, row.id));
          if (previous) await storage.delete(previous).catch(() => undefined);
        } catch (error) {
          throw new BilledFailureError(`could not save the preview of "${row.name}": ${errorText(error)}`, made.usage, { cause: error });
        }
        return { data: made, usage: made.usage };
      },
    });
    usages.push(paid.data.usage);
    await reportProgress(Math.round(((index + 1) / targets.length) * 95));
  }

  const costUsd = usages.reduce((sum, usage) => sum + usage.costUsd, 0);
  log.info(`${usages.length} style previews, $${costUsd.toFixed(4)}`);
  return {
    kind: "image",
    provider: provider.name,
    model: usages[0]?.model ?? provider.model,
    scenes: 0,
    assets: usages.length,
    totalMs: 0,
    costUsd: Number(costUsd.toFixed(6)),
  };
}
