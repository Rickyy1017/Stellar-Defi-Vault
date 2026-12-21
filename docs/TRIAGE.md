# Vulnerability Triage Workflow

This workflow applies to privately reported vulnerabilities affecting Stellar
DeFi Vault source, deployed contracts, release tooling, operator tooling, or
integrations maintained by this repository.

## Private advisory intake

Report vulnerabilities through the private channel listed in
[SECURITY.md](SECURITY.md). Do not open a public issue or pull request for an
active vulnerability. Reports should include affected component/network,
reproduction steps, impact, proof of concept, suggested severity, and
discoverer contact information. The intake maintainer acknowledges the report,
preserves the original evidence, assigns an internal identifier, and restricts
the discussion to the security-response team.

## Severity rubric

| Severity | Examples | Initial handling |
|---|---|---|
| Critical | Active theft or irreversible loss, compromised deployment/admin key, broad unauthorized control | Immediate containment and incident-response activation |
| High | Exploitable loss or unauthorized action requiring limited preconditions | Private fix and expedited release planning |
| Medium | Security-impacting behavior with substantial prerequisites or limited scope | Scheduled private fix and controlled disclosure |
| Low | Defense-in-depth, low-impact misconfiguration, or non-exploitable weakness | Normal private tracking and release coordination |

Severity may be raised when exploitability, affected value, number of users,
key compromise, or deployed-contract exposure is worse than initially reported.
The final severity and confidence level are recorded in the private advisory.

## Response targets

- Critical: acknowledge within 4 hours and convene responders immediately.
- High: acknowledge within 1 business day and begin triage immediately.
- Medium/Low: acknowledge within 3 business days.
- Until a fix is available, provide a status update at least weekly for
  Critical/High reports and at least every two weeks for Medium/Low reports.
  These targets are goals, not guarantees.

## Private remediation

The response lead opens a private repository or private fork for reproducer,
fix, review, and release work. No fix branch, patch, or proof of exploit may
be public while it could create avoidable exploitation risk. The fix receives
review from at least one maintainer not involved in the original report,
including affected contract, migration/deployment, rollback, and monitoring
analysis. Public GitHub issues are created only after disclosure coordination
and should contain no exploit details that were not yet approved for release.

## Backports

Backports are selected from affected deployed or supported releases, not solely
from the current default branch. Critical fixes are backported to every active
deployment or supported release with the vulnerable code. High fixes are
backported where practical and risk warrants. Medium/Low fixes may be included
in normal releases unless a supported deployment remains materially exposed.
The advisory records supported versions, backport decisions, and patch releases.

## Coordinated disclosure

The response lead proposes a disclosure date based on fix readiness,
deployment/upgrade time, user remediation needs, and reporter availability.
Absent exceptional active exploitation or an externally agreed deadline,
coordinate toward disclosure within 90 days of validated triage. If needed,
extend the deadline with a documented reason and reporter agreement. Public
disclosure should include affected versions/components, impact, mitigations,
fixed release(s), deployment status, and credits, without unnecessary
exploitation detail.

Disclosure is accelerated for credible active exploitation. It may be
delayed when a fix or deployment cannot safely complete and documented
containment remains effective.

## Credit policy

We credit reporters who request credit and follow the private-reporting process,
subject to safe publication and applicable law. Reporter-provided names or
handles are used only with consent. Anonymous reports remain anonymous.
Credit does not imply a bounty award. Test/security engagements must not use
reports to demand attribution or confidentiality terms outside this process.

