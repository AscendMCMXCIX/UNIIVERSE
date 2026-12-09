# ADR 0001: one repository; 2.0 on the `uniiverse-2.0` branch

- **Status:** Accepted, 9 Dec 2026.
- **Deciders:** the owner's directive (one repository, a dedicated 2.0 branch); the details below by the 2.0 development.

## Context

The directive asks for UNIIVERSE 2.0 to live in the existing repository, on a dedicated branch, with the website kept fully supported. `main` deploys to production on its own (Vercel). The repository has been public since 6 Nov 2026, and its own rules (`CLAUDE.md`) protect `main`: pull requests only, green CI, and the owner's approval to merge.

## Decision

- **One repository, a pnpm workspace.** The web app stays the root package, built by Vercel from the root as before. The desktop client is `apps/desktop` (`pnpm-workspace.yaml`: `apps/*`), and its native shell is `apps/desktop/src-tauri`.
- **One product codebase.** The desktop compiles the web app's own `src/` (ADR 0003). Code that the server and the desktop share lives in `src/`. Nothing is copied, except for a documented stop-gap with a planned removal: the session guards in `apps/desktop/src/platform/session.ts`, until the shared guards land in the foundation phase.
- **All 2.0 work is on `uniiverse-2.0`**, branched from `main` at `88ff57d`, or on short-lived branches off it. When `main` moves (1.0 fixes continue), `origin/main` is merged into `uniiverse-2.0`, never rebased, and the suites run again.
- **Reaching production.** 2.0 reaches `main` only through pull requests in reviewable batches, each with green CI and the owner's approval. Those that change the database or production behaviour also need the conditions of `docs/2.0/PRESERVATION.md` §6: a fresh, passing backup and an additive migration only.
- **No Vercel preview builds from 2.0 work**: no `preview/...` branch, and no `[preview]` in a commit message (PRESERVATION.md §6, rule 2).

## Alternatives considered

- **A separate repository.** It contradicts the directive, and the web and desktop would drift apart.
- **A long-lived fork, or a copy of `src/` inside `apps/desktop`.** Every web change would have to be carried over by hand. Parity would decay.
- **Git submodules or a published shared package.** They add release mechanics for code that changes together.

## Consequences

- **Vercel and the workspace.** Once 2.0 merges, Vercel's install at the root also installs the desktop's dependencies, the Tauri CLI's native binary among them. Two changes go into the merge pull request, with the owner's approval because they shape production deployments:
  - an install filter, so Vercel installs the web app only;
  - `apps/desktop/` added to the paths `scripts/vercel-ignore-build.sh` skips. Today a desktop-only merge would start a production deployment, costing Active CPU (ADR 0009).
- **CI.** The web's CI keeps covering the shared code. A desktop job (a Windows build and the native checks) needs a new workflow, which is the owner's approval (`CLAUDE.md` §6; `docs/2.0/TESTING.md`).
- **Merging `main` into the branch** keeps the eventual 2.0 pull requests small to review against `main`.

## Evidence

`pnpm-workspace.yaml`; `apps/desktop`; the branch's history from `c6a1ce9` (the preservation record) onwards; `docs/2.0/PRESERVATION.md`.
