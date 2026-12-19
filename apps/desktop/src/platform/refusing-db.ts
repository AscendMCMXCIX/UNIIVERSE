/*
  The refusing database (8s; desktop-session.md §3.7): what the app's pages get while nobody is
  signed in on this PC (K1 rows 5, 6 and 11), in place of the local copy, which is not opened then.
  It is a handle like the copy's (db-create.ts), so the pages that render signed out (the sign-in,
  the password step and the privacy notice) run as they do on the website; every query it is given
  rejects with NotSignedInError, before anything is read or written, and nothing is opened: no
  worker, no private file system, no memory database. The web's own reads already fall back where a
  signed-out page needs them to (the sign-in's branding: src/components/auth/brand-frame.tsx), so a
  refusal there shows the fallback. Each refusal is logged with the table it was for, never the
  query or its values, so the browser tests can hold a signed-out page to what it may read.
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import { openDesktopDb, type DbHandle } from "./db-create";

export class NotSignedInError extends Error {
  override readonly name = "NotSignedInError";
  constructor() {
    super("Nobody is signed in on this PC, so there is no local data to read.");
  }
}

/** What the start logs for each refused call, with the table it was for: never the query or its values. */
export const REFUSED_LINE = "[desktop] signed out: a database call was refused";

/**
 * The first table a statement names (after FROM, INTO or UPDATE): a name from the app's schema. The
 * statement's values are its parameters, which are never read here.
 */
function tableOf(statement: unknown): string | null {
  if (typeof statement !== "string") return null;
  return /\b(?:from|into|update)\s+"?([a-z_][a-z0-9_]*)"?/i.exec(statement)?.[1]?.toLowerCase() ?? null;
}

/** A client whose every call rejects with NotSignedInError; closing it does nothing. */
export function refusingClient(): PGliteInterface {
  const refuse = async (statement?: unknown): Promise<never> => {
    const table = tableOf(statement);
    console.info(table ? `${REFUSED_LINE} (${table})` : REFUSED_LINE);
    throw new NotSignedInError();
  };
  const client = {
    waitReady: Promise.resolve(),
    ready: true,
    closed: false,
    query: refuse,
    sql: refuse,
    exec: refuse,
    transaction: refuse,
    listen: refuse,
    describeQuery: refuse,
    close: async () => {},
  };
  return client as unknown as PGliteInterface;
}

/** The refusing database, as a handle the app's pages read through (db-client.ts). */
export function refusingDb(): Promise<DbHandle> {
  return openDesktopDb(refusingClient(), { description: "No local database: nobody is signed in on this PC" });
}
