# ADR-0006: DCO sign-off enforcement

- **Status:** Accepted
- **Date:** 2026-12-18
- **Related:** issue #1009; `CONTRIBUTING.md`; `.github/workflows/dco.yml`

## Context

Contributions must be certifiable under the project license. Without a
clear origin check, maintainers cannot show that every patch was offered by
someone entitled to submit it. The realistic options are a Developer
Certificate of Origin (DCO) via `Signed-off-by` trailers, a Contributor
License Agreement (CLA), or neither (trust + license file only).

## Decision

**Use DCO sign-off.** Every human commit carries a `Signed-off-by: Name
<email>` line added with `git commit -s`. CI enforces the trailer on every PR
(`.github/workflows/dco.yml`). Bot commits (Dependabot, GitHub Actions,
Renovate, other `*[bot]` authors) are exempt — a maintainer bypass for
automation, not for humans. `CONTRIBUTING.md` documents `git commit -s` and
how to amend a missing sign-off.

## Consequences

- Origin is certified per commit without a separate legal portal or CLA
  bot account.
- Contributors used to plain `git commit` must remember `-s` or amend;
  the docs and the CI error message show the fix.
- Bot PRs merge without forcing fake sign-offs on machine commits.
- Switching to a CLA later would need a new ADR and a migration note; this
  record is superseded, not edited in place.

## Alternatives considered

- **CLA (CLA-assistant or similar).** Stronger legal posture and easier
  relicensing, but adds a third-party bot, account linking, and friction for
  drive-by Soroban contributors. Overhead not justified for this project.
- **Neither.** Relies on inbound=outbound of the repo license alone. Weaker
  audit trail for bounty/Wave rewards and for any later license change.
- **`Signed-off-by` only on the final squash commit.** Cheaper for authors,
  but loses per-commit provenance and conflicts with rebase workflows.

## References

- `CONTRIBUTING.md` — `git commit -s` and amend instructions
- `.github/workflows/dco.yml` — PR check and bot exemption
- `docs/adr/README.md` — ADR index and when a change needs an ADR
