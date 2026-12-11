# ADR 0020: review scaled to risk, and the standing approval to merge into `uniiverse-2.0` (D6)

- **Status:** Accepted, 11 Dec 2026, by the owner.
- **Amends [ADR 0019](0019-decisions-under-delegation.md)** and `docs/2.0/PLAN.md` §4: how 2.0 work is reviewed and merged. **Settles D6** in `docs/2.0/DECISION_REGISTER.md`.

## Context

Until 11 Dec 2026, every 2.0 change got broad multi-agent review: panels of reviewers, and skeptics on each finding, including routine and medium-risk work. On 10 Dec this used up the account's weekly usage allowance in about a day of work, and nothing moved until the allowance reset.

The owner's message of 11 Dec 2026:

> "Scale review depth according to risk immediately. I want to maximise meaningful development progress within the available weekly usage allowance without compromising security, stability, correctness or the premium quality of UNIIVERSE 2.0."

> "D6 is approved. You have standing permission to merge validated pull requests into the dedicated uniiverse-2.0 branch without repeatedly requesting my approval. Required checks must pass, and production main remains protected."

## Decision

**1. Review depth follows risk.**

| Risk | What it gets |
|---|---|
| Low | Standard automated validation and targeted regression tests. |
| Medium | One independent review, targeted regression tests and integration validation. A finding is fixed with a regression test that fails before the fix; it is not sent to skeptics. |
| High | Comprehensive independent reviews, skeptic panels and rigorous validation. |

High risk always covers authentication, permissions, privacy, Riot compliance, synchronisation, data integrity, database migrations, application signing, update security and production infrastructure. `CLAUDE.md` §8 still applies.

**2. Less ceremony, the same bar.**
- No review of unchanged code, no second review of a routine fix, and no workflow where one agent or a direct check is enough.
- Targeted tests between milestones (`CLAUDE.md` §2). The full regression suite and a comprehensive independent review run at the major integration milestones in `PLAN.md` §3, and before release.
- Documents are updated when a phase ends. Implementation detail goes in commit messages.

**3. D6: merging into `uniiverse-2.0`.** A validated pull request merges without asking the owner when:
- every required check on its latest commit has passed: `CI gate`, and the Desktop workflow's jobs where they run;
- its review, at its risk tier, is done and its findings are settled;
- it is up to date with `uniiverse-2.0`, since a push to that branch runs no CI.

It merges with the "merge" method and `expectedHeadSha`. Nothing is pushed straight to `uniiverse-2.0`; merges of `main` into it go through a pull request too. Nothing merges into `main` under D6: `main` stays protected, and every change to it still needs the owner's approval (`CLAUDE.md` §1, §4 and §9).

## What does not change

- Production stays exactly 1.0 until D8.
- No paid service, and nothing outside the agreed scope.
- Riot's key stays server-side (ADR 0007, as corrected by ADR 0019).
- The verification levels of `PLAN.md` §1.
- Decisions that need the owner stay with the owner (`DECISION_REGISTER.md`).

## Consequences

- Fewer agents per change, so each week's allowance covers more work.
- A medium-risk defect that a skeptic might have caught early is caught by its regression test, by integration validation, or at the next milestone's comprehensive review instead.
- Phases no longer wait for a merge approval between them. A merged phase is the base for the next one, so integration happens often and in small steps.
