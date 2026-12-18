# Maintaining Stellar DeFi Vault

How maintainers handle incoming work so decisions stay consistent. This covers
triage, review standards, and low-quality PRs (#1012).

## Triage flow

1. **Label** every new issue within one business day: `bug`, `enhancement`,
   `documentation`, or `question`. Add `good first issue` / `help wanted` when
   the scope is clear and bounded. Add `needs-manual-review` when a change can
   affect contract behaviour.
2. **Estimate complexity** as one of Low / Medium / High and note it on the
   issue (label or comment). Low fits a single focused PR; High needs design
   discussion or an ADR first.
3. **Duplicates:** if the report matches an open issue, close it as `duplicate`
   and link the original. If the original is closed, open a fresh issue rather
   than reopening a stale thread unless the regression is identical.
4. **Claim and reassign:** a contributor claims an issue by commenting and
   waiting for assignment. Assignment is the claim. If there is no PR or
   meaningful progress after **7 days**, unassign and return the issue to the
   pool with a polite note. Reassign sooner if the assignee says they cannot
   continue.
5. **Scope:** if an issue is underspecified, ask one concrete question and
   mark it `question` until answered. Do not start design in review comments.

## Review checklist for contract changes

Contract PRs touch consensus-critical code. Walk this list on every change to
`src/`:

- **Auth:** every privileged entrypoint still requires the expected admin or
  role check; no new callable path skips `require_admin` (or equivalent).
- **Arithmetic:** integer math only; rounding direction is explicit and
  matches `docs/adr/0001-rounding-model.md`; no unchecked casts or overflows
  on share/reward/fee paths.
- **Storage:** keys follow `docs/STORAGE_KEYS.md` / `docs/STORAGE_LAYOUT.md`;
  no silent reuse of an existing key; migration story if a layout changes.
- **Events:** new state changes emit the documented events (`docs/EVENTS.md`);
  event names stay within `symbol_short` limits.
- **Tests:** unit tests cover the happy path and the failure edges; snapshot
  files under `test_snapshots/` are **not** committed.
- **Docs:** public entrypoints have doc comments; `docs/INTERFACE_SPEC.md` and
  any affected docs are updated in the same PR.

## Extra scrutiny (two reviewers)

Any PR that changes **accounting** (shares, rewards, fees, caps), **admin
powers** (roles, pauses, upgrades, parameters), or **upgrade paths** requires
**two approving reviews** before merge. The second reviewer focuses on the
threat model and economic invariants, not style.

## Low-quality and incomplete PRs

| Situation | Policy |
| --- | --- |
| No tests | Request tests or a maintainer-written follow-up issue. Do not merge behaviour changes without coverage. |
| Bundles unrelated issues | Ask the author to split. One concern per PR. Close if ignored after the response window. |
| Author did not read/review their own PR | If the diff looks machine-generated or the author cannot answer basic questions, close with feedback and invite a focused retry. |
| Drive-by refactors + fix | Accept the fix; ask to drop or split the unrelated refactor. |

## Response-time targets

| Stage | Target |
| --- | --- |
| First triage / label | 1 business day |
| First review on a ready PR | 3 business days |
| Follow-up after author push | 2 business days |
| Stale assignment reclaim | 7 days without progress |

## Closing politely

When closing without merge, always leave:

1. What is missing or out of scope (one sentence).
2. What would make a future PR mergeable.
3. Thanks for the attempt.

Example:

> Thanks for the patch. We are closing this because the change bundles three
> unrelated refactors and has no tests for the fee path. A focused PR that only
> fixes the rounding bug, with a unit test for the zero-share case, would be
> welcome.

Never say a reward “will be paid”; use tentative language when discussing
Wave eligibility.
