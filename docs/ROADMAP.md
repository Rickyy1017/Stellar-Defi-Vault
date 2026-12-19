# Backlog Roadmap & Dependency Map

## Theme Epics

- **Accounting core** *(foundation)* — `#820` share/asset conversion views, core vault math
- **Positions and locks** — multi-position tracking (`depends on Accounting core`)
- **Rewards** — `#791` lifetime emission cap (`depends on Accounting core`, `Positions and locks`)
- **Governance** — timelock and parameter updates (`depends on Accounting core`)
- **Strategies** — external yield routing (`depends on Accounting core`, `Positions and locks`)
- **Security hardening** — `#917` `require_auth_for_args` (`depends on Accounting core`, `Governance`)
- **Tooling** — `#1031` roadmap generator (`depends on Accounting core`)
- **Docs** — specs and guides (`depends on Accounting core`, `Rewards`)

## Dependency Graph

```mermaid
flowchart TD
  Accounting["Accounting core (foundation)"]
  Positions["Positions and locks"]
  Rewards["Rewards & emission caps (#791)"]
  Governance["Governance & timelocks"]
  Strategies["Strategies & yield routing"]
  Security["Security hardening (#917)"]
  Tooling["Tooling & roadmap (#1031)"]
  Docs["Docs & specs (#820)"]
  Accounting --> Positions
  Accounting --> Rewards
  Positions --> Rewards
  Accounting --> Governance
  Accounting --> Strategies
  Positions --> Strategies
  Accounting --> Security
  Governance --> Security
  Accounting --> Tooling
  Accounting --> Docs
  Rewards --> Docs
```
