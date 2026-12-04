# Public REST API v1, PAT Security Ceiling, and Pruned-Tombstone Delta Sync

OpenBudget exposes its external developer and companion-ingestion surface under a dedicated, versioned `/api/v1/...` namespace documented via auto-generated OpenAPI 3.1, using native integer minor units rather than milliunits, authenticated by **Budget**-scoped **Personal Access Tokens** capped below workspace administration, and synchronized incrementally via a monotonic **Budget Revision** paired with a 90-day pruned tombstone table.

## Considered Options

- **Opening existing internal `/api/budgets/...` SPA routes to bearer tokens**: Rejected because SPA routes evolve with frontend views and carry session-coupled assumptions, whereas external scripts, iOS FinanceKit bridges, and OpenAPI clients require a versioned, backward-compatible wire contract.
- **Using YNAB-style milliunits (`1000 = 1 unit`) on `/api/v1`**: Rejected because OpenBudget's ledger natively stores exact integer minor units per currency (`getMinorUnitExponent`), and converting to/from milliunits introduces unnecessary precision/scaling surprises for 0-decimal (JPY) and 3-decimal (KWD) currencies while creating drift between internal and public representations.
- **Allowing an `Owner`'s `read-write` Personal Access Token to perform admin operations**: Rejected because a leaked script token should never be able to mint additional tokens, invite household members, delete a **Budget**, or exfiltrate **Bank Connection** credentials; those operations remain strictly session-only in the web UI.
- **Permanent soft-delete (`deleted_at`) flags on ledger tables for Delta Sync**: Rejected because filtering soft-deleted rows in every accounting, rollover, and SQL report query permanently complicates the write/read model and risks accidental inclusion in balances; a compact `sync_tombstone` table with a 90-day retention window and `410 Gone` (`cursor_expired`) fallback keeps active ledger tables clean.

## Consequences

- **Stable public surface sharing domain services**: `/api/v1` delegates to the same service layer as the SPA and enforces **Budget Mode** invariants (`422` on cross-mode monthly budget mutations per ADR-0002), **Transaction Rules** execution (defaulting `apply_rules: true` on `import_id` ingestion and `false` on manual creates), `Needs Review` defaults, and `409 Conflict` reconciled-transaction protection.
- **Live role enforcement & admin isolation**: **Personal Access Tokens** (prefixed `ob_pat_`, SHA-256 hashed at rest, scoped to explicit **Budgets** or all accessible **Budgets** plus `read`/`read-write`) are capped live by the creator's current **Budget Role**, so demoting or removing a member immediately restricts or revokes access without waiting for token expiry; OAuth 2.0, Outbound Webhooks, and a built-in MCP Server can layer cleanly onto `/api/v1` later.
- **Predictable self-hosted operations**: Configurable per-token sliding-window rate limits (default 300 req/min, `0` to disable on trusted LANs) and 500-item batch bounds protect SQLite single-writer responsiveness while enabling high-throughput local companion tools (ADR-0004).
