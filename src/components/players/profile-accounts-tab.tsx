import type { Db } from "@/server/db/types";
import type { Session } from "@/server/auth/permissions";
import { canManageRiotAccounts, canViewPlayerStats, hasPermission } from "@/server/auth/permissions";
import { defaultPlatform } from "@/server/auth/signup";
import { type ProfileHeaderData } from "@/server/players/profile-header";
import { accountForBrowser, listAccountsForPlayer, withoutRank } from "@/server/accounts/repository";
import { getMatchSyncStatus } from "@/server/accounts/refresh";
import { dataStatus } from "@/domain/data-status";
import { describeAccountSync } from "@/domain/account-status";
import { getPlayerDataReport } from "@/server/proficiency/provenance";
import { Fold } from "@/components/ui/fold";
import { RiotAccountsPanel } from "@/components/team/riot-accounts-panel";
import { PlayerDataPanel } from "@/components/team/player-data-panel";
import { ErrorBoundary } from "@/components/error-boundary";
import type { PortraitChampion } from "@/components/champion-portrait";
import { championMap, IdentitySync, refreshFor } from "./profile-sections";
import { riotKeyConfigured } from "@/server/riot/configured";

/* The player profile's Riot Accounts tab (components/players/profile-sections.tsx has the frame shared by every tab). */

/** Riot Accounts: linked accounts and their sync state; data diagnostics for data admins only. */
export async function ProfileAccountsTab(props: { db: Db; header: ProfileHeaderData; session: Session | null }) {
  return (
    <>
      <IdentitySync header={props.header} session={props.session} />
      <ProfileAccountsTabBody {...props} />
    </>
  );
}

async function ProfileAccountsTabBody({ db, header, session }: { db: Db; header: ProfileHeaderData; session: Session | null }) {
  const player = header.player;
  const riotConfigured = riotKeyConfigured();
  const dataAdmin = hasPermission(session, "manage-data");
  // A teammate's ranks are a statistic: without "view teammates' statistics" the accounts reach the
  // browser without them (withoutRank), as the header's rank does; one's own always.
  const showRank = canViewPlayerStats(session, player.id);
  const [accounts, sync, report, championsById] = await Promise.all([
    listAccountsForPlayer(db, player.id),
    getMatchSyncStatus(db, player.id),
    dataAdmin
      ? getPlayerDataReport(db, player, { riotConfigured }).catch((err: Error) => {
          console.error(JSON.stringify({ level: "error", event: "player.report.failed", error: err.message }));
          return null;
        })
      : Promise.resolve(null),
    dataAdmin ? championMap(db) : Promise.resolve({} as Record<string, PortraitChampion>),
  ]);
  return (
    <div className="space-y-5">
      <RiotAccountsPanel
        playerId={player.id}
        accounts={accounts.map((a) => (showRank ? accountForBrowser(a) : withoutRank(accountForBrowser(a))))}
        riotConfigured={riotConfigured}
        defaultPlatform={defaultPlatform()}
        editable={canManageRiotAccounts(session, player.id)}
        title="Riot accounts"
        heading="section"
        theirs={session?.playerId !== player.id}
        status={dataStatus({ accounts: accounts.map((a) => describeAccountSync({ syncStatus: a.syncStatus, syncError: a.syncError, lastSyncAt: a.lastSyncAt, puuid: a.puuid, resolveAttempts: a.resolveAttempts, history: a.historyBackfill, riotConfigured })), checkedAt: sync.checkedAt, attemptedAt: sync.attemptedAt, newestGameAt: sync.newestGameAt })}
        refresh={refreshFor(session, player.id, sync)}
      />
      {report ? (
        <Fold title="Data diagnostics" description="Admins: every champion's collected history and rating inputs" testId="data-diagnostics">
          <ErrorBoundary label="Riot data">
            <PlayerDataPanel report={report} championsById={championsById} admin playerName={player.displayName} selfView={session?.playerId === player.id} showAccounts={false} />
          </ErrorBoundary>
        </Fold>
      ) : null}
    </div>
  );
}
