# ADR 0010: the website stays first-class, with one-to-one parity

- **Status:** Accepted, 9 Dec 2026.
- **Amended by [ADR 0022](0022-connectivity-required.md)**, 11 Dec 2026: the desktop requires the internet, so its "offline indicators" are connection indicators.

## Context

The directive requires:

- the existing website preserved and fully supported, with one-to-one functional parity between the website and the desktop;
- all valuable functionality, data, accounts, configuration and visual identity kept;
- no disruption to production during development;
- no existing functionality silently omitted, and nothing retired or rejected restored without approval.

## Decision

- **The website is not deprecated, frozen or reduced.** It stays the product's public face and a complete client. 1.0 fixes continue on `main` and are merged into `uniiverse-2.0` (ADR 0001).
- **Parity by construction.** The desktop renders the web's own pages (ADR 0003), so a page exists on both or on neither. `docs/2.0/FEATURE_PARITY.md` lists every page, API route, layout and write, with its desktop plan. A difference between the two is either an adaptation the desktop needs (the install prompt does not apply, links open in the system browser) or a gap, which blocks release until closed or accepted by the owner.
- **Additions for the desktop that make sense on the web go on the web too**, such as the "signed-in devices" list of ADR 0006 if the owner approves it. Purely desktop concerns stay desktop-only: the sync status, offline indicators and the update prompt.
- **Server changes are additive**:
  - new endpoints under `/api/desktop/`;
  - new tables and nullable columns;
  - triggers that do not change what the web reads or writes.

  Production changes follow `docs/2.0/PRESERVATION.md` §6: a fresh verified backup, the owner's passphrase check, the owner's approval, then the Production check.
- **The web's suites stay green on every 2.0 change**: `pnpm verify` and the database tests locally; the full browser suite in CI once a pull request is ready.
- **The visual identity is kept**: the same tokens, components and one-screen desktop pages. Changes for a "premium desktop-first" feel are design changes to the shared system, which both clients get, reviewed with screenshots as `CLAUDE.md` §2 asks.
- **Nothing retired or rejected comes back without the owner's approval.** For example, the desktop session's lifetime (ADR 0006) is put to the owner, because "remember this device" was retired on the web.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Freeze the website while 2.0 is built | Members would lose fixes for months, against the directive. |
| Rebuild the website on the desktop's stack afterwards | There is nothing to gain: the desktop already uses the web's own code. |

## Consequences

- **2.0 merges to `main` in batches** that each keep the website whole. Desktop-only changes do not deploy the website (ADR 0001); server additions deploy like any 1.0 change, under the deploy budget (`CLAUDE.md` §4).
- **The release checklist** (`docs/2.0/PLAN.md`) includes a parity review: `FEATURE_PARITY.md` against the release, and the web's Production check after the server additions deploy.
