import { cookies } from "next/headers";
import { getAppDb } from "@/server/bootstrap";
import { requirePageAccess } from "@/server/auth/page-access";
import { queryAudit } from "@/server/audit/log";
import { auditQueryFor, readAuditFilters } from "@/server/audit/filters";
import { auditBatchCap, rowsPerPageCap } from "@/server/demo/test-hooks";
import { listUsers } from "@/server/repositories/users";
import { PageHeader } from "@/components/ui/page-header";
import { AuditLog } from "@/components/admin/audit-log";
import { WS_COLUMN } from "@/components/ui/workspace-classes";
import { cn } from "@/lib/cn";

export const dynamic = "force-dynamic";

const PAGE = 50;

/**
 * Audit Logs: every recorded admin and security action, newest first, 50 at a time with Load older,
 * filtered by category, person and dates. The record is written by the server actions after a
 * change succeeds, is only ever added to, and never holds a password, a token, a key or a count of
 * sign-in sessions. On a desktop window one paged list that fits the window, Next going on past the
 * 50 loaded (docs/RESPONSIVE.md, "One-screen desktop pages", Audit Logs).
 */
export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePageAccess("manage-users", "manage-branding", "manage-data");
  const filters = readAuditFilters(await searchParams);
  const db = await getAppDb();
  const jar = await cookies();
  // A browser test's smaller batch (the in-memory demo only: server/demo/test-hooks.ts); 50 everywhere else.
  const page = auditBatchCap(jar) ?? PAGE;
  const [rows, accounts] = await Promise.all([auditQueryFor(db, filters).then((q) => queryAudit(db, { ...q, limit: page + 1 })), listUsers(db)]);
  const people = accounts.map((u) => ({ id: u.id, name: u.playerName ?? u.displayName ?? u.username })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className={cn("space-y-5", WS_COLUMN)}>
      <PageHeader admin sectionNamed eyebrow="Admin Mode" title="Audit Logs" description="Who changed accounts, access, passwords, settings or jobs, newest first. Passwords and keys are never recorded." />
      <AuditLog key={JSON.stringify(filters)} entries={rows.slice(0, page)} more={rows.length > page} filters={filters} people={people} cap={rowsPerPageCap(jar)} />
    </div>
  );
}
