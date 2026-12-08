import { MIN_PASSWORD_LENGTH } from "@cg/shared";
import { setPasswordByEmail } from "../data/users";
import { closeDb } from "../db/client";

/**
 * Recovery: sets a user's password directly in the database.
 *
 * For when the owner is locked out. The password comes from the NEW_PASSWORD
 * environment variable, never from an argument, so it does not end up in shell
 * history or a process list.
 *
 *   NEW_PASSWORD='something long' pnpm user:set-password owner@example.com
 *
 * In PowerShell:  $env:NEW_PASSWORD='something long'; pnpm user:set-password owner@example.com
 */

const email = process.argv[2];
const password = process.env.NEW_PASSWORD ?? "";

if (!email || password.length < MIN_PASSWORD_LENGTH) {
  console.error(
    `Usage: NEW_PASSWORD=<at least ${MIN_PASSWORD_LENGTH} characters> pnpm user:set-password <email>`,
  );
  process.exit(2);
}

try {
  const found = await setPasswordByEmail(email, password);
  console.log(found ? `Password updated for ${email}.` : `No user with the email ${email}.`);
  process.exitCode = found ? 0 : 1;
} finally {
  await closeDb();
}
