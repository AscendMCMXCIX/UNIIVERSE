/*
  The refusing database (8s; desktop-session.md §3.7): what the app's pages get while nobody is
  signed in on this PC (K1 rows 5, 6 and 11), in place of the local copy, which is not opened then.
  It is a handle like the copy's (db-create.ts), so the pages that render signed out (the sign-in,
  the password step and the privacy notice) run as they do on the website; every query it is given
  rejects with NotSignedInError, before anything is read or written, and nothing is opened: no
  worker, no private file system, no memory database. The web's own reads already fall back where a
  signed-out page needs them to (the sign-in's branding: src/components/auth/brand-frame.tsx), so a
  refusal there shows the fallback. Each refusal is logged as a class alone, never the query.
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import { openDesktopDb, type DbHandle } from "./db-create";

export class NotSignedInError extends Error {
  override readonly name = "NotSignedInError";
  constructor() {
    super("Nobody is signed in on this PC, so there is no local data to read.");
  }
}

/** What the start logs for each refused call: a class, never the query. */
export const REFUSED_LINE = "[desktop] signed out: a database call was refused";

/** A client whose every call rejects with NotSignedInError; closing it does nothing. */
export function refusingClient(): PGliteInterface {
  const refuse = async (): Promise<never> => {
    console.info(REFUSED_LINE);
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
