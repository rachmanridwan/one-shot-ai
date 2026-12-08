import { createHash, randomBytes } from "node:crypto";
import type {
  AuthUser,
  CreateInviteResponse,
  InviteInfo,
  ListUsersResponse,
  UpdateUserInput,
  UserListItem,
  UserRole,
} from "@cg/shared";
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "../db/client";
import { invites, users, type UserRow } from "../db/schema";
import { env } from "../env";
import { hashPassword } from "../lib/password";
import { createLogger } from "../logger";

const log = createLogger("users");

/** How long an invite link works. */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function toAuthUser(row: UserRow): AuthUser {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export async function getUserById(id: string): Promise<UserRow | undefined> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}

export async function getUserByEmail(email: string): Promise<UserRow | undefined> {
  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.email, normaliseEmail(email)))
    .limit(1);
  return row;
}

export async function recordLogin(id: string): Promise<void> {
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, id));
}

/** First day of the current month, 00:00 UTC. Monthly limits count from here. */
export function monthStartUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Makes sure there is an owner, and that no project or past spend is left without
 * one.
 *
 * On a fresh install with an existing database (everything from the single-user
 * days), the first owner is created from OWNER_EMAIL and AUTH_PASSWORD, so the old
 * password keeps working, and all earlier projects and spend become theirs. After
 * that, passwords live in the database and AUTH_PASSWORD is no longer read.
 */
export async function ensureOwner(): Promise<void> {
  let [owner] = await db
    .select()
    .from(users)
    .where(and(eq(users.role, "owner"), isNull(users.disabledAt)))
    .orderBy(asc(users.createdAt))
    .limit(1);

  let created = false;
  if (!owner) {
    const anyUser = await db.select({ id: users.id }).from(users).limit(1);
    if (anyUser.length > 0) {
      throw new Error(
        "There are users but no active owner. Re-enable an owner in the database, " +
          "or run: pnpm --filter @cg/server user:set-password <email>",
      );
    }
    const [row] = await db
      .insert(users)
      .values({
        email: normaliseEmail(env.OWNER_EMAIL),
        name: "Owner",
        passwordHash: await hashPassword(env.AUTH_PASSWORD),
        role: "owner",
      })
      .returning();
    if (!row) throw new Error("failed to create the owner account");
    owner = row;
    created = true;
    log.info(`created the owner account ${owner.email}`);
  }

  await db.execute(sql`update projects set owner_id = ${owner.id} where owner_id is null`);
  await db.execute(sql`
    update jobs j set user_id = p.owner_id
    from projects p where j.project_id = p.id and j.user_id is null
  `);
  await db.execute(sql`
    update usage_logs u set user_id = p.owner_id
    from projects p where u.project_id = p.id and u.user_id is null
  `);
  await db.execute(sql`
    update paid_requests r set user_id = p.owner_id
    from projects p where r.project_id = p.id and r.user_id is null
  `);

  if (created) {
    // Spend whose project was deleted is still the owner's, from the single-user days.
    await db.execute(sql`update usage_logs set user_id = ${owner.id} where user_id is null`);
    await db.execute(sql`update paid_requests set user_id = ${owner.id} where user_id is null`);
  }
}

// --- Admin --------------------------------------------------------------------

export async function listUsersWithSpend(): Promise<ListUsersResponse> {
  const since = monthStartUtc();
  const rows = await db.execute<{
    id: string;
    email: string;
    name: string;
    role: UserRole;
    monthly_limit_usd: number | null;
    disabled_at: Date | null;
    created_at: Date;
    last_login_at: Date | null;
    spent: number;
  }>(sql`
    select u.id, u.email, u.name, u.role, u.monthly_limit_usd, u.disabled_at,
           u.created_at, u.last_login_at,
           coalesce((select sum(l.cost_usd) from usage_logs l
                     where l.user_id = u.id and l.created_at >= ${since}), 0)::double precision as spent
    from users u
    order by u.created_at asc
  `);

  const items: UserListItem[] = rows.rows.map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    monthlyLimitUsd: row.monthly_limit_usd === null ? null : Number(row.monthly_limit_usd),
    disabled: row.disabled_at !== null,
    createdAt: new Date(row.created_at).toISOString(),
    lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
    spentThisMonthUsd: Number(row.spent),
  }));

  const pending = await db
    .select()
    .from(invites)
    .where(and(isNull(invites.usedAt), gt(invites.expiresAt, new Date())))
    .orderBy(desc(invites.createdAt));

  return {
    users: items,
    invites: pending.map((row) => ({
      id: row.id,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    })),
  };
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createInvite(
  createdBy: string,
  role: UserRole,
): Promise<CreateInviteResponse> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const [row] = await db
    .insert(invites)
    .values({ tokenHash: hashToken(token), role, createdBy, expiresAt })
    .returning();
  if (!row) throw new Error("failed to create the invite");
  return {
    id: row.id,
    token,
    path: `/invite/${token}`,
    role,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function revokeInvite(id: string): Promise<boolean> {
  const removed = await db
    .delete(invites)
    .where(and(eq(invites.id, id), isNull(invites.usedAt)))
    .returning({ id: invites.id });
  return removed.length > 0;
}

export async function inviteInfo(token: string): Promise<InviteInfo> {
  const [row] = await db
    .select()
    .from(invites)
    .where(
      and(
        eq(invites.tokenHash, hashToken(token)),
        isNull(invites.usedAt),
        gt(invites.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row
    ? { valid: true, role: row.role, expiresAt: row.expiresAt.toISOString() }
    : { valid: false, role: null, expiresAt: null };
}

/**
 * True for a Postgres unique violation (23505). Drizzle wraps driver errors, so the
 * code is on the error itself or on its `cause`.
 */
function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string }).code;
  const causeCode = (error as { cause?: { code?: string } }).cause?.code;
  return code === "23505" || causeCode === "23505";
}

export type AcceptInviteResult =
  | { ok: true; user: UserRow }
  | { ok: false; reason: "invalid_invite" | "email_taken" };

/**
 * Spends the invite and creates the account in one transaction, so a taken email
 * does not use up the link, and the same link can never create two accounts.
 */
export async function acceptInvite(
  token: string,
  input: { name: string; email: string; password: string },
): Promise<AcceptInviteResult> {
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx) => {
      const [invite] = await tx
        .update(invites)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(invites.tokenHash, hashToken(token)),
            isNull(invites.usedAt),
            gt(invites.expiresAt, new Date()),
          ),
        )
        .returning();
      if (!invite) return { ok: false as const, reason: "invalid_invite" as const };

      const [user] = await tx
        .insert(users)
        .values({
          email: normaliseEmail(input.email),
          name: input.name,
          passwordHash,
          role: invite.role,
        })
        .returning();
      if (!user) throw new Error("failed to create the user");

      await tx.update(invites).set({ usedBy: user.id }).where(eq(invites.id, invite.id));
      return { ok: true as const, user };
    });
  } catch (error) {
    // 23505 is a unique violation: the email already has an account. The
    // transaction has rolled back, so the invite is still usable.
    if (isUniqueViolation(error)) {
      return { ok: false, reason: "email_taken" };
    }
    throw error;
  }
}

export type UpdateUserResult =
  | { ok: true; user: UserRow }
  | { ok: false; reason: "not_found" | "last_owner" };

/** Applies an admin change, never leaving the install without an active owner. */
export async function updateUser(id: string, patch: UpdateUserInput): Promise<UpdateUserResult> {
  const target = await getUserById(id);
  if (!target) return { ok: false, reason: "not_found" };

  const losesOwner =
    target.role === "owner" &&
    target.disabledAt === null &&
    (patch.role === "member" || patch.disabled === true);
  if (losesOwner) {
    const others = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "owner"), isNull(users.disabledAt), sql`${users.id} <> ${id}`))
      .limit(1);
    if (others.length === 0) return { ok: false, reason: "last_owner" };
  }

  const [row] = await db
    .update(users)
    .set({
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.monthlyLimitUsd !== undefined ? { monthlyLimitUsd: patch.monthlyLimitUsd } : {}),
      ...(patch.disabled !== undefined
        ? { disabledAt: patch.disabled ? new Date() : null }
        : {}),
    })
    .where(eq(users.id, id))
    .returning();
  if (!row) return { ok: false, reason: "not_found" };
  return { ok: true, user: row };
}

/** Sets a password directly. Used by the recovery script, not by any route. */
export async function setPasswordByEmail(email: string, password: string): Promise<boolean> {
  const updated = await db
    .update(users)
    .set({ passwordHash: await hashPassword(password) })
    .where(eq(users.email, normaliseEmail(email)))
    .returning({ id: users.id });
  return updated.length > 0;
}
