import {
  NO_STYLES,
  STYLE_PAYLOAD_SCHEMAS,
  normaliseContentInputs,
  type AuthUser,
  type CreateStyleInput,
  type ProjectStyles,
  type ProjectStylesInput,
  type StyleKind,
  type StyleOption,
  type StylePayloads,
  type UpdateStyleInput,
} from "@cg/shared";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../db/client";
import { projects, styleOptions, type ProjectRow, type StyleOptionRow } from "../db/schema";
import { storage } from "../storage";
import { createLogger } from "../logger";
import { LEGACY_PRESETS, STYLE_SEEDS } from "./seed/style-options";

const log = createLogger("styles");

/** Marks that the starter set has been written. After it exists, nothing is re-seeded. */
const SEED_GUARD = "seed:style_options:v1";

/**
 * Writes the starter choices the first time the app starts, and never again.
 *
 * They are ordinary rows from then on: edit one, archive one, and it stays that way
 * after a restart. In the same transaction, every project made before styles existed
 * (it points at one of the three old presets) is given the choices that reproduce its
 * look. One lock and one guard row make this safe when the API and the worker start at
 * the same moment.
 */
export async function ensureStyleOptions(): Promise<void> {
  const seeded = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('cg:seed-styles', 0))`);
    const guard = await tx.execute(sql`select 1 from settings where key = ${SEED_GUARD}`);
    if (guard.rows.length > 0) return false;

    const rows = await tx
      .insert(styleOptions)
      .values(
        STYLE_SEEDS.map((option) => ({
          kind: option.kind,
          name: option.name,
          description: option.description,
          payload: option.payload,
          isSeed: true,
          ownerId: null,
        })),
      )
      .returning({ id: styleOptions.id, kind: styleOptions.kind, name: styleOptions.name });

    const idOf = (kind: StyleKind, name: string) =>
      rows.find((row) => row.kind === kind && row.name === name)?.id;

    for (const [presetId, names] of Object.entries(LEGACY_PRESETS)) {
      const visualStyleId = idOf("visual_style", names.visualStyle);
      const toneId = idOf("tone", names.tone);
      const captionStyleId = idOf("caption_style", names.captionStyle);
      const musicMoodId = idOf("music_mood", names.musicMood);
      if (!visualStyleId || !toneId || !captionStyleId || !musicMoodId) continue;
      await tx
        .update(projects)
        .set({ visualStyleId, toneId, captionStyleId, musicMoodId })
        .where(and(eq(projects.presetId, presetId), isNull(projects.visualStyleId)));
    }

    await tx.execute(
      sql`insert into settings (key, value) values (${SEED_GUARD}, ${JSON.stringify({ seededAt: new Date().toISOString() })}::jsonb)`,
    );
    return true;
  });

  if (seeded) log.info(`wrote ${STYLE_SEEDS.length} starter style choices and carried over the old presets`);
}

// --- Reading -----------------------------------------------------------------

/**
 * Shared choices (no owner) are everyone's. A private choice is only its maker's.
 * The owner's own choices are shared, so the whole install can use them.
 */
export function canEditStyle(user: AuthUser, row: Pick<StyleOptionRow, "ownerId">): boolean {
  return row.ownerId === null ? user.role === "owner" : row.ownerId === user.id;
}

export async function toWireStyleOption(row: StyleOptionRow, user: AuthUser): Promise<StyleOption> {
  return {
    previewUrl: row.previewKey ? await storage.url(row.previewKey) : null,
    id: row.id,
    kind: row.kind,
    name: row.name,
    description: row.description,
    payload: row.payload,
    isSeed: row.isSeed,
    shared: row.ownerId === null,
    mine: row.ownerId === user.id,
    canEdit: canEditStyle(user, row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const visibleTo = (user: AuthUser) =>
  and(isNull(styleOptions.archivedAt), or(isNull(styleOptions.ownerId), eq(styleOptions.ownerId, user.id)));

export async function listStyleOptions(user: AuthUser, kind?: StyleKind): Promise<StyleOption[]> {
  const rows = await db
    .select()
    .from(styleOptions)
    .where(kind ? and(visibleTo(user), eq(styleOptions.kind, kind)) : visibleTo(user))
    .orderBy(asc(styleOptions.kind), asc(styleOptions.createdAt), asc(styleOptions.name));
  return Promise.all(rows.map((row) => toWireStyleOption(row, user)));
}

/**
 * The visual styles this person may give a sample picture: only ones they may change. With no
 * ids, the ones that have no picture yet; with ids, exactly those (to make a picture again).
 */
export async function stylePreviewTargets(user: AuthUser, ids?: string[]): Promise<StyleOptionRow[]> {
  const rows = await db
    .select()
    .from(styleOptions)
    .where(and(visibleTo(user), eq(styleOptions.kind, "visual_style")))
    .orderBy(asc(styleOptions.createdAt), asc(styleOptions.name));
  const mine = rows.filter((row) => canEditStyle(user, row));
  return ids ? mine.filter((row) => ids.includes(row.id)) : mine.filter((row) => !row.previewKey);
}

/** A choice this person can see and use (not archived), or undefined. */
async function getVisible(user: AuthUser, id: string): Promise<StyleOptionRow | undefined> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return undefined;
  const [row] = await db
    .select()
    .from(styleOptions)
    .where(and(eq(styleOptions.id, id), visibleTo(user)))
    .limit(1);
  return row;
}

// --- Writing -----------------------------------------------------------------

export type StyleWriteResult =
  | { ok: true; row: StyleOptionRow }
  | { ok: false; reason: "not_found" | "forbidden" | "invalid_payload"; message: string };

function checkPayload(kind: StyleKind, payload: unknown): { ok: true; data: unknown } | { ok: false; message: string } {
  const parsed = STYLE_PAYLOAD_SCHEMAS[kind].safeParse(payload);
  if (parsed.success) return { ok: true, data: parsed.data };
  const first = parsed.error.issues[0];
  const where = first && first.path.length > 0 ? `${first.path.join(".")}: ` : "";
  return { ok: false, message: `${where}${first?.message ?? "invalid"}` };
}

export async function createStyleOption(user: AuthUser, input: CreateStyleInput): Promise<StyleWriteResult> {
  const checked = checkPayload(input.kind, input.payload);
  if (!checked.ok) return { ok: false, reason: "invalid_payload", message: checked.message };
  const [row] = await db
    .insert(styleOptions)
    .values({
      kind: input.kind,
      name: input.name,
      description: input.description,
      payload: checked.data,
      isSeed: false,
      // The owner's choices are shared with everyone; a member's are their own.
      ownerId: user.role === "owner" ? null : user.id,
    })
    .returning();
  if (!row) throw new Error("failed to create the style choice");
  return { ok: true, row };
}

export async function updateStyleOption(
  user: AuthUser,
  id: string,
  patch: UpdateStyleInput,
): Promise<StyleWriteResult> {
  const existing = await getVisible(user, id);
  if (!existing) return { ok: false, reason: "not_found", message: "not found" };
  if (!canEditStyle(user, existing)) {
    return { ok: false, reason: "forbidden", message: "You can only change choices you made. Make a copy to change this one." };
  }
  let payload: unknown = undefined;
  if (patch.payload !== undefined) {
    const checked = checkPayload(existing.kind, patch.payload);
    if (!checked.ok) return { ok: false, reason: "invalid_payload", message: checked.message };
    payload = checked.data;
  }
  const [row] = await db
    .update(styleOptions)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(payload !== undefined ? { payload } : {}),
      updatedAt: new Date(),
    })
    .where(eq(styleOptions.id, id))
    .returning();
  return row ? { ok: true, row } : { ok: false, reason: "not_found", message: "not found" };
}

/** A copy anyone can make of anything they can see; it belongs to them under the usual rule. */
export async function duplicateStyleOption(user: AuthUser, id: string): Promise<StyleWriteResult> {
  const source = await getVisible(user, id);
  if (!source) return { ok: false, reason: "not_found", message: "not found" };
  const [row] = await db
    .insert(styleOptions)
    .values({
      kind: source.kind,
      name: `${source.name} (copy)`.slice(0, 80),
      description: source.description,
      payload: source.payload,
      isSeed: false,
      ownerId: user.role === "owner" ? null : user.id,
    })
    .returning();
  if (!row) throw new Error("failed to copy the style choice");
  return { ok: true, row };
}

/** Archived choices vanish from pickers, but projects that use one keep working. */
export async function archiveStyleOption(user: AuthUser, id: string): Promise<StyleWriteResult> {
  const existing = await getVisible(user, id);
  if (!existing) return { ok: false, reason: "not_found", message: "not found" };
  if (!canEditStyle(user, existing)) {
    return { ok: false, reason: "forbidden", message: "You can only archive choices you made." };
  }
  const [row] = await db
    .update(styleOptions)
    .set({ archivedAt: new Date(), updatedAt: new Date() })
    .where(eq(styleOptions.id, id))
    .returning();
  return row ? { ok: true, row } : { ok: false, reason: "not_found", message: "not found" };
}

// --- A project's choices -----------------------------------------------------

type ChoiceColumns = Pick<
  ProjectRow,
  "contentTypeId" | "visualStyleId" | "toneId" | "captionStyleId" | "musicMoodId"
>;

export const NO_CHOICES: ChoiceColumns = {
  contentTypeId: null,
  visualStyleId: null,
  toneId: null,
  captionStyleId: null,
  musicMoodId: null,
};

/** A project's choices with their contents. An unset or unreadable choice is null. */
export async function resolveProjectStyles(choices: ChoiceColumns): Promise<ProjectStyles> {
  // Callers pass a whole project row, so read only the five choice columns.
  const ids = [
    choices.contentTypeId,
    choices.visualStyleId,
    choices.toneId,
    choices.captionStyleId,
    choices.musicMoodId,
  ].filter((id): id is string => typeof id === "string");
  if (ids.length === 0) return NO_STYLES;
  const rows = await db.select().from(styleOptions).where(inArray(styleOptions.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));

  const pick = <K extends StyleKind>(id: string | null, kind: K) => {
    const row = id ? byId.get(id) : undefined;
    if (!row || row.kind !== kind) return null;
    const parsed = STYLE_PAYLOAD_SCHEMAS[kind].safeParse(row.payload);
    if (!parsed.success) {
      // A hand-edited or old record that no longer fits its shape falls back to the
      // default rather than breaking every job on the project.
      log.warn(`style choice "${row.name}" does not fit its shape, using the default`);
      return null;
    }
    return { id: row.id, name: row.name, payload: parsed.data as StylePayloads[K] };
  };

  return {
    contentType: pick(choices.contentTypeId, "content_type"),
    visualStyle: pick(choices.visualStyleId, "visual_style"),
    tone: pick(choices.toneId, "tone"),
    captionStyle: pick(choices.captionStyleId, "caption_style"),
    musicMood: pick(choices.musicMoodId, "music_mood"),
  };
}

const CHOICE_KEYS = {
  contentTypeId: "content_type",
  visualStyleId: "visual_style",
  toneId: "tone",
  captionStyleId: "caption_style",
  musicMoodId: "music_mood",
} as const satisfies Record<keyof ChoiceColumns, StyleKind>;

export type ChoiceUpdate =
  | { ok: true; choices: ChoiceColumns; contentInputs: Record<string, string> }
  | { ok: false; message: string };

/**
 * Checks what a person asked for and works out the project's new choices.
 *
 * Each id must be a choice they can see, not archived, of the right kind. The values
 * for the content type's extra details are cleaned against that type's definitions,
 * and required ones must be filled in whenever the details or the type are being set.
 */
export async function planProjectChoices(
  user: AuthUser,
  current: ChoiceColumns & { contentInputs: Record<string, string> },
  input: ProjectStylesInput,
): Promise<ChoiceUpdate> {
  const choices: ChoiceColumns = {
    contentTypeId: current.contentTypeId,
    visualStyleId: current.visualStyleId,
    toneId: current.toneId,
    captionStyleId: current.captionStyleId,
    musicMoodId: current.musicMoodId,
  };

  for (const [field, kind] of Object.entries(CHOICE_KEYS) as Array<[keyof ChoiceColumns, StyleKind]>) {
    const wanted = input[field];
    if (wanted === undefined) continue;
    if (wanted === null) {
      choices[field] = null;
      continue;
    }
    const row = await getVisible(user, wanted);
    if (!row || row.kind !== kind) return { ok: false, message: `That ${kind.replace("_", " ")} is not available.` };
    choices[field] = row.id;
  }

  const touchesInputs = input.contentInputs !== undefined || input.contentTypeId !== undefined;
  let contentInputs = current.contentInputs;
  if (touchesInputs) {
    const resolved = await resolveProjectStyles(choices);
    const definitions = resolved.contentType?.payload.inputs ?? [];
    const cleaned = normaliseContentInputs(definitions, input.contentInputs ?? current.contentInputs);
    if (cleaned.invalid.length > 0) return { ok: false, message: `Enter a number for: ${cleaned.invalid.join(", ")}.` };
    if (cleaned.missing.length > 0) return { ok: false, message: `Fill in: ${cleaned.missing.join(", ")}.` };
    contentInputs = cleaned.values;
  }

  return { ok: true, choices, contentInputs };
}
