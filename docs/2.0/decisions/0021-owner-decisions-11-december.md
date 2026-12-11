# ADR 0021: the owner's decisions of 11 December 2026

- **Status:** Accepted, 11 Dec 2026, by the owner, in answer to `docs/2.0/DECISION_REGISTER.md`.
- **Settles** D2 (the route), D4 (option B, with a new requirement), D7, D8's approach, AW6, and D9 for now. **Directs** A6 and Q1b. **Records** a requirement on connectivity, which [ADR 0022](0022-connectivity-required.md) settles.
- **Amends** [ADR 0008](0008-updates-and-signing.md) (the route), [ADR 0019](0019-decisions-under-delegation.md) (D4 no longer awaits an acknowledgement; option F returns as the requirement below), [ADR 0004](0004-local-database.md) (the copy at rest) and `CLAUDE.md` §9 (AW6).

## Context

The owner read the decision register and answered it on 11 Dec 2026. The parts this record turns into decisions, in the owner's words:

> "The Microsoft Store is our preferred distribution method. Do not purchase any alternative signing service without my approval. Ensure certification testers cannot access unnecessary personal information or administrative functionality."

> "Proceed with option B and its eight safeguards. Investigate whether reliable device-encryption verification is possible without elevated privileges. I want appropriate protection before sensitive information is downloaded, not merely a warning users can overlook."

> "My original requirement was that the desktop application requires internet connectivity, with locally cached data primarily serving performance purposes. Reconcile this discrepancy before progressing further into the sync architecture. I want local-first performance without unrestricted offline access."

## Decisions

### D2: the Microsoft Store

The owner answered yes to all three of D2's questions:
1. Microsoft's certification testers may sign in with a restricted demo account, with privacy safeguards (below).
2. Members' Microsoft account email addresses may be collected, only for private distribution: the Store's private audience.
3. Each release may wait for certification, up to three business days, with no same-day fixes.

The Store, with a private audience, is the preferred route. It holds only if the free packaging check and Microsoft's first certification, at phase 18, both pass. If either fails, the signed-installer options and D2.1 come back to the owner. Nothing is bought meanwhile, and no alternative signing service is bought without the owner's approval.

**The certification account.** Testers must not reach personal information they do not need, nor any administrative function. Before the first submission:
- It is an account made for certification alone. It has no administrator or owner rights and no player profile, and it is never the verification account.
- The server decides what it can read. Its scope leaves out real members' and players' personal details that certification does not need, and its desktop copy holds only that scope. The phase 8 and 9 designs settle how, with tests on the server and the desktop. This is a permissions and privacy change, so it gets the high-risk review of ADR 0020.
- It is switched off outside certification. Its password is changed after each certification, and stays out of this repository, logs and chats.
- The privacy notice says testers use it (Q1a).
- Anything it needs on production goes into D8's request.

**Members' Microsoft account emails** are held only in Partner Center, by the owner. They never go into the UNIIVERSE database, this repository, a log or a chat. The privacy notice's "No email address or phone number is asked for or stored" changes in the owner's wording (Q1a).

**Consequences:**
- Store builds use the Store's updates. So D3 (release hosting), D3-a, A5 (the update key) and D2.1 are set aside, and come back only if the Store route fails. The Tauri updater already built stays in the code, switched off in Store builds. Phase 16 builds the Store package and its submission in place of the release repository and the update endpoint.
- The free checks of D2 and A7 proceed: they package the app as MSIX, then install and run it as a new standard user, with Defender on, on the Windows runner. They run only when the Desktop workflow is started by hand with `package_checks` set to true, within D5.
- The first submission needs a working server and the certification account, so it waits for D8's "go" at phase 18 (Store policies 10.3.1 and 10.3.2).
- The owner registers at storedeveloper.microsoft.com, with a publisher display name other than "UNIIVERSE", preferably not their legal name. Later the owner reserves the name, when asked, and sets up the private audience. These are the owner's account steps, and nothing assumes them done until the owner says so.
- Certification may still ask for consent steps (Store policies 10.5.2 and 10.5.3) or for players' details to be left out. Either would change scope, so it comes back to the owner.

### D4: option B, and protection before anything sensitive is downloaded

**Option B and its eight additions are accepted** (ADR 0019, D4). They no longer wait for an acknowledgement through Q1a. Q1a still states what B leaves on a PC.

**A new requirement:** appropriate protection must be in place before sensitive information is downloaded, and a warning a member can overlook is not enough. ADR 0019's addition 1 ("Encryption first") only advised. Now it is enforced. The protection is checked before the first sync on a PC writes member data to its disk. On a PC where it cannot be confirmed, no member data is written to the disk. The rule covers the copy, the image cache's pictures of members, and anything else that holds what a member may see.

What "confirmed" can mean depends on an investigation, which comes first: can a standard user's process read reliably whether the system drive is encrypted, with a key that is not in the clear? Device encryption "waiting for activation" leaves the key in the clear. The investigation:
- reads the documented and undocumented routes, such as the shell property `System.Volume.BitLockerProtection`, which Explorer reads without administrator rights;
- tests them on the Windows runner, in a step started by hand within D5;
- reports which states each route can tell apart, and how it fails.

The design follows from the result, in phase 8:
- **If verification is reliable:** the copy and the members' pictures are written only on a verified PC. On any other PC the app keeps them in memory for the session. It still works online, but starts more slowly, and nothing of members' data stays behind. The app shows why, and how to turn encryption on.
- **If verification is not reliable:** the options come back to the owner before phase 8 closes. They include memory-only for every PC, and encryption inside the app (option D).

Either way, ADR 0019's option F, no copy on an unprotected PC, comes back. ADR 0019 rejected F for two reasons. It would leave out offline use, which the owner has now said is not a requirement (Connectivity, below). And no documented check reads a drive's state without administrator rights, which is what the investigation tests. This is privacy-critical, so it gets the high-risk review of ADR 0020.

### D7: the revised testing schedule

Accepted:
- the local production-build harness;
- the three moved tests (phase 9's measurement, phase 13's first signed-in run on the owner's PC, phase 16's update on real hardware);
- the Store route's move of phase 16's other real-hardware checks to phase 18.

Release checklist item 8 is met by the local harness's figures together with a controlled measuring run against production after D8's "go". The owner's PC alone runs on production for a few days before members get the build.

### D8: the approach

Approved: one itemised production change request at phase 14's close, with the backup requirements, the rollback plan and a final explicit approval at phase 18. This approves the approach only. It authorises no deployment, no production database change and no merge into `main`.

### AW6: the two native surfaces

Approved: the external-link handler and the image scheme stay as built. Each keeps its narrow scope, its documented permission-equivalent and its security tests. `CLAUDE.md` §9 is amended in both places:
- a new native power is "a named command, or a native handler or scheme with a recorded permission-equivalent and tests";
- `PLAN.md` holds "the phases, the release checklist, the tracked items and the progress log; the owner's open decisions are in `docs/2.0/DECISION_REGISTER.md`".

### D9: CommunityDragon's art stays switched off on the desktop

Option A stays built and switched off, behind its size cap of zero, until Riot confirms that the desktop may keep copies. Until then the desktop ships the fallbacks (C). Visual parity is kept wherever it is legally permitted: the fallbacks keep the web's sizes, colours, layout and meaning, and differ only in the art itself. Turning A on still needs its own security review, a check on Windows and AW6's image scheme widened to the 15 files. Riot's answer arrives through A6. If Riot refuses, both clients change, the website included, and that comes back to the owner.

### A6 and Q1b

- **A6:** #389's text adds Store distribution and Microsoft's certification testers, and the desktop ticket adds the matching question. Its final description and ticket go to the owner for submission.
- **Q1b:** the sentence in #388 is acceptable in principle. Production's image host is confirmed before it is final.
- For both, the owner gets the final text and the passing checks before approving their merges into `main`.

### A1 to A4

The owner does these separately. Nothing assumes any of them done until the owner says so. A2 remains a gate of D8.

### Connectivity: the desktop requires the internet

The owner's requirement: the desktop app requires an internet connection. Its local data serves performance, not unrestricted offline use. "Local-first performance without unrestricted offline access."

The plan had read the directive's local-first wording as including offline use:
- `PLAN.md`'s phase 12, "Offline functionality", with offline reading and queued offline writes;
- ADR 0005 ruled out an online-only client as against the directive;
- ADR 0003 and ADR 0019 used offline use as an argument.

The owner's statement corrects that reading. [ADR 0022](0022-connectivity-required.md) records the design that meets it and amends each document that assumed offline use. No further sync architecture work goes ahead until it is accepted.

## Consequences

- **Less to build:** no offline queue and no offline reading, and for the Store route, no release repository, update key or update endpoint.
- **More to build:**
  - the encryption check and the memory-only mode (D4);
  - the certification account's restricted scope (D2);
  - the connectivity design of ADR 0022.
- **Still the owner's:**
  - the Store registration and, later, the name reservation, the private audience and each submission;
  - A1 to A4, A7, Q1a and AW1;
  - D8's request at phase 14 and its "go" at phase 18;
  - approving #388 and #389 into `main` once their final texts and checks are sent.
- **Unchanged:** no paid service; production stays 1.0 until D8; Riot's key stays server-side (ADR 0007, as corrected by ADR 0019).
