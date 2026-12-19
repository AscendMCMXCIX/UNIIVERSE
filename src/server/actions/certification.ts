"use server";

import { revalidatePath } from "@/server/revalidate";
import { getAppDb } from "@/server/bootstrap";
import { requireOwner } from "@/server/auth/guards";
import { closeCertificationWindow, createCertificationAccount, extendCertificationWindow, openCertificationWindow } from "@/server/auth/certification-account";
import { UserError } from "@/server/repositories/users";

/*
  The certification account's panel (Admin → People; ADR 0021's D2; auth/certification-account.ts):
  create it, switch it on, extend its window, switch it off. The Owner's alone (requireOwner), and
  the website's alone: each is in NOT_ON_DESKTOP (src/lib/desktop-actions.ts), because switching on
  answers with the window's password, which never crosses the desktop's action call. The password is
  in that one answer and nowhere else: nothing here logs it, records it or keeps it. Each change is
  recorded in the activity log by its own transaction (certification-account.ts).
*/

type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };

const fail = (err: unknown): Result<never> => ({ ok: false, error: err instanceof UserError || (err as Error).name === "NotAuthorizedError" ? (err as Error).message : "Something went wrong. Please try again." });

/** The panel's page shows the account's state from the database: it is drawn again on its next request. */
function touch() {
  revalidatePath("/admin/people");
}

export async function createCertificationAccountAction(): Promise<Result<{ userId: string }>> {
  try {
    const session = await requireOwner();
    const db = await getAppDb();
    const { userId } = await createCertificationAccount(db, session);
    touch();
    return { ok: true, data: { userId } };
  } catch (err) {
    return fail(err);
  }
}

/** "Switch on for certification": the new window's password, once, with its username and end, for the notes the panel fills in. */
export async function openCertificationWindowAction(): Promise<Result<{ username: string; password: string; endsAt: string }>> {
  try {
    const session = await requireOwner();
    const db = await getAppDb();
    const opened = await openCertificationWindow(db, session);
    touch();
    return { ok: true, data: { username: opened.username, password: opened.password, endsAt: opened.endsAt.toISOString() } };
  } catch (err) {
    return fail(err);
  }
}

/** "Extend by 7 days": the window's new end. */
export async function extendCertificationWindowAction(): Promise<Result<{ endsAt: string }>> {
  try {
    const session = await requireOwner();
    const db = await getAppDb();
    const { endsAt } = await extendCertificationWindow(db, session);
    touch();
    return { ok: true, data: { endsAt: endsAt.toISOString() } };
  } catch (err) {
    return fail(err);
  }
}

/** "Switch off now": `closed` false when it was already off (nothing changed, nothing recorded). */
export async function closeCertificationWindowAction(): Promise<Result<{ closed: boolean }>> {
  try {
    const session = await requireOwner();
    const db = await getAppDb();
    const result = await closeCertificationWindow(db, session, "owner");
    touch();
    return { ok: true, data: result };
  } catch (err) {
    return fail(err);
  }
}
