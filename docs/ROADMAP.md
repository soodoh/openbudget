# OpenBudget Feature Parity Roadmap (`v0.3` – `v0.7`)

This roadmap captures the prioritized release plan for OpenBudget (`apps/web`) covering YNAB and Monarch Money feature parity — including dual-mode budgets (**Zero-Based Mode** and **Forecast Mode**) — produced from the completed wayfinding effort **[YNAB & Monarch feature parity roadmap](https://github.com/soodoh/openbudget/issues/21)**.

- **Canonical Domain Language:** [`GLOSSARY.md`](../GLOSSARY.md)
- **Standing Posture:** Self-hostable (`apps/web` SQLite + Drizzle + Better Auth) with pluggable / BYO-provider integrations, responsive mobile web, and strict mode-isolated planning engines over a shared ledger.
- **Execution Tracking:** All **In** capabilities below are packaged as `ready-for-agent` GitHub spec issues organized into Milestones [`v0.3`](https://github.com/soodoh/openbudget/milestone/1) through [`v0.7`](https://github.com/soodoh/openbudget/milestone/5) with native GitHub `blocked_by` dependency edges. Specs marked _(Human verification)_ include an explicit Human Verification Checklist for live third-party credentials/services alongside automated mocked contract tests.

---

## Release Milestones & Implementation Specs

### [`v0.3`](https://github.com/soodoh/openbudget/milestone/1) — Dual-Mode Foundation, Shared Ledger Core & Zero-Based Parity

Locks the immutable **Budget Mode** foundation, lands all cross-cutting shared ledger schema primitives up front (**Tags**, **Original Statement**, **Per-Transaction Hide**, **Review Queue** core, **Account Balance Snapshots**, expanded **Scheduled Transactions**, **Attachments**), and brings **Zero-Based Mode** to full YNAB parity.

| Spec                                                                                                                                                         | Mode Scope          | Dependencies                                          | Notes                               |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------ | :---------------------------------------------------- | :---------------------------------- |
| [Dual-mode budget architecture, invariants, and Fresh Start mode bridge](https://github.com/soodoh/openbudget/issues/39)                                     | Shared Core         | — _(Start here)_                                      | ADR-0001, ADR-0002                  |
| [Shared ledger primitives: Tags, Original Statement, Hide, Review Queue core, and Account Balance Snapshots](https://github.com/soodoh/openbudget/issues/40) | Shared Core         | Dual-mode foundation                                  | ADR-0002, ADR-0005, ADR-0007        |
| [Expanded Scheduled Transactions and auto-posting engine](https://github.com/soodoh/openbudget/issues/41)                                                    | Shared Core         | Dual-mode foundation; Shared ledger primitives        | ADR-0006                            |
| [Zero-Based Mode parity: Targets, Target Snooze, Targets Summary, Auto-Assign, and Recent Moves](https://github.com/soodoh/openbudget/issues/42)             | **Zero-Based Mode** | Dual-mode foundation; Expanded Scheduled Transactions | ADR-0002, ADR-0005                  |
| [Shared workspace UX: Focused Views, Split Transfers, Starred Accounts, Bulk Actions, and Hide Amounts](https://github.com/soodoh/openbudget/issues/43)      | Shared Core         | Shared ledger primitives                              | ADR-0002                            |
| [Transaction Attachments and pluggable external storage](https://github.com/soodoh/openbudget/issues/44)                                                     | Shared Core         | Dual-mode foundation                                  | ADR-0003 _(Human verification: S3)_ |

### [`v0.4`](https://github.com/soodoh/openbudget/milestone/2) — Forecast Mode & Transaction Automation

Delivers OpenBudget's headline **Forecast Mode** (**Flex Layout**, **Category Layout**, **Group-Level Budgeting**, opt-in signed **Rollover**, Monthly Command Ledger, and 12-month Yearly **Budget Calendar**) alongside **Payee** Management and the unified cascading **Transaction Rules** Studio.

| Spec                                                                                                                            | Mode Scope        | Dependencies                                          | Notes                                            |
| :------------------------------------------------------------------------------------------------------------------------------ | :---------------- | :---------------------------------------------------- | :----------------------------------------------- |
| [Forecast Mode planning engine, Group-Level Budgeting, and signed Rollover](https://github.com/soodoh/openbudget/issues/45)     | **Forecast Mode** | Dual-mode foundation; Expanded Scheduled Transactions | ADR-0001, ADR-0002                               |
| [Forecast Mode Command Ledger UI and 12-month Yearly Budget Calendar](https://github.com/soodoh/openbudget/issues/46)           | **Forecast Mode** | Shared workspace UX; Forecast Mode planning engine    | Prototype: `prototype/forecast-budget-grid`      |
| [Payee Management and 2-of-3 habit-learned auto-categorization](https://github.com/soodoh/openbudget/issues/47)                 | Shared Core       | Shared ledger primitives                              | ADR-0002                                         |
| [Cascading Transaction Rules engine, Studio UI, X-Ray debugger, and Quick Rule](https://github.com/soodoh/openbudget/issues/48) | Shared Core       | Shared ledger primitives; Payee Management            | Prototype: `prototype/transaction-rules-builder` |

### [`v0.5`](https://github.com/soodoh/openbudget/milestone/3) — Automated Bank Sync, Wealth, Debt & Goals

Unlocks automated transaction & balance ingestion behind an encrypted pluggable `BankSyncProvider` architecture (**SimpleFIN Protocol v2**, **Teller**, **BYO Plaid**) and adds complete off-budget wealth/debt tracking (**Loan Accounts**, **Loan Planner**, **Forecast Mode** **Goals**, and **Investment Accounts** with FX & EOD price feeds).

| Spec                                                                                                                                           | Mode Scope                 | Dependencies                                                                 | Notes                                                   |
| :--------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------- | :--------------------------------------------------------------------------- | :------------------------------------------------------ |
| [Bank Sync core (encrypted vault, scheduler, Pending/Match pipeline) and SimpleFIN v2 adapter](https://github.com/soodoh/openbudget/issues/49) | Shared Core                | Shared ledger primitives; Expanded Scheduled Transactions; Transaction Rules | ADR-0004 _(Human verification: SimpleFIN)_              |
| [Bank Sync Tier-1 provider adapters: Teller (mTLS) and BYO Plaid](https://github.com/soodoh/openbudget/issues/50)                              | Shared Core                | Bank Sync core                                                               | ADR-0004 _(Human verification: Teller/Plaid)_           |
| [Loan Accounts and Multi-Debt Loan Planner (Avalanche vs. Snowball)](https://github.com/soodoh/openbudget/issues/51)                           | Shared Core + Mode Bridges | Shared ledger primitives; Zero-Based parity; Bank Sync core                  | ADR-0005; Prototype: `prototype/goals-and-loan-planner` |
| [Forecast Mode account-backed Goals (Save Up, Pay Down, Fund Allocations, Spend from Goal)](https://github.com/soodoh/openbudget/issues/52)    | **Forecast Mode**          | Forecast planning engine; Transaction Rules; Loan Accounts & Loan Planner    | ADR-0005; Prototype: `prototype/goals-and-loan-planner` |
| [Investment Accounts, Holdings, and pluggable Market Data / FX feeds](https://github.com/soodoh/openbudget/issues/53)                          | Shared Core                | Shared ledger primitives; Bank Sync core; Teller & BYO Plaid                 | ADR-0005 _(Human verification: Market/FX/Plaid)_        |

### [`v0.6`](https://github.com/soodoh/openbudget/milestone/4) — Analytics, Recurring Calendar, Dashboard & Household Collaboration

Polishes the daily-driver analytical, recurring, overview, and multiplayer household experience: zero-SMTP Shareable Invite Links, **Member Attribution**, full **Review Queue** UX, upgraded **Reports** & **Cash Flow Report** Sankey, top-level **Recurring** Calendar/List with cadence auto-detection, and the customizable Focus Stream **Dashboard**.

| Spec                                                                                                                                                       | Mode Scope                 | Dependencies                                                                                                     | Notes                                          |
| :--------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------- | :--------------------------------------------------------------------------------------------------------------- | :--------------------------------------------- |
| [Household collaboration: Invite Links, Member Attribution, and full Review Queue UX](https://github.com/soodoh/openbudget/issues/54)                      | Shared Core                | Shared ledger primitives; Transaction Rules                                                                      | ADR-0007                                       |
| [Reports overhaul: unified filtering, Saved Reports, and upgraded Income vs. Expense / Trends / Net Worth](https://github.com/soodoh/openbudget/issues/55) | Shared Core                | Shared ledger primitives; Shared workspace UX; Household collaboration                                           | ADR-0002, ADR-0007                             |
| [Cash Flow Report and interactive Sankey diagram](https://github.com/soodoh/openbudget/issues/56)                                                          | Shared Core + Mode-Aware   | Forecast Mode Goals; Reports overhaul                                                                            | Prototype: `prototype/cash-flow-and-dashboard` |
| [Top-level Recurring Calendar/List and local cadence auto-detection](https://github.com/soodoh/openbudget/issues/57)                                       | Shared Core                | Shared ledger primitives; Expanded Scheduled Transactions                                                        | ADR-0006                                       |
| [Customizable Dashboard (Focus Stream + Widget Dock) and navigation refresh](https://github.com/soodoh/openbudget/issues/58)                               | Shared Core + Mode-Adapted | Zero-Based parity; Forecast UI; Forecast Goals; Investments; Collaboration; Reports; Cash Flow Sankey; Recurring | Prototype: `prototype/cash-flow-and-dashboard` |

### [`v0.7`](https://github.com/soodoh/openbudget/milestone/5) — Migration Importers & Public REST API v1

Ships frictionless atomic new-**Budget** onboarding from YNAB and Monarch Money against the finalized schema, alongside the versioned `/api/v1` REST API for scripts, mobile companions, and self-hosted automation.

| Spec                                                                                                                                   | Mode Scope                          | Dependencies                                                                                            | Notes                                      |
| :------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- | :------------------------------------------------------------------------------------------------------ | :----------------------------------------- |
| [Migration Import framework and versioned OpenBudget JSON Restore](https://github.com/soodoh/openbudget/issues/59)                     | Shared Core                         | Dual-mode; Ledger primitives; Forecast engine; Rules; Loans; Goals; Investments; Collaboration; Reports | Atomic new-**Budget** commits              |
| [YNAB Migration Importers: YNAB Direct API and YNAB Export ZIP](https://github.com/soodoh/openbudget/issues/60)                        | **Zero-Based Mode** _(overridable)_ | Migration Import framework                                                                              | _(Human verification: YNAB API/ZIP)_       |
| [Monarch Money multi-file CSV bundle Migration Importer](https://github.com/soodoh/openbudget/issues/61)                               | **Forecast Mode** _(overridable)_   | Migration Import framework                                                                              | _(Human verification: Monarch CSV bundle)_ |
| [Public REST API v1 (/api/v1), Personal Access Tokens, and Budget Revision Delta Sync](https://github.com/soodoh/openbudget/issues/62) | Shared Core                         | Dual-mode; Ledger primitives; Forecast engine; Rules; Collaboration                                     | ADR-0008                                   |

---

## Architecture Decision Records & Reference Branches

### Architecture Decision Records (`docs/adr/`)

- [ADR-0001: Immutable Budget Mode with Fresh Start as the Conversion Bridge](./adr/0001-immutable-budget-mode-with-fresh-start-conversion.md)
- [ADR-0002: Shared Ledger with Mode-Isolated Planning Engines](./adr/0002-shared-ledger-with-mode-isolated-planning-engines.md)
- [ADR-0003: Pluggable External Storage for Transaction Attachments](./adr/0003-pluggable-external-attachment-storage.md)
- [ADR-0004: Pluggable Bank Sync Adapters and Encrypted Credential Vault](./adr/0004-pluggable-bank-sync-and-encrypted-credential-vault.md)
- [ADR-0005: Mode-Separated Goals and Targets with Shared Wealth Accounts](./adr/0005-mode-separated-goals-and-targets-with-shared-wealth-accounts.md)
- [ADR-0006: Unify Recurring Tracking on Scheduled Transactions](./adr/0006-unify-recurring-tracking-on-scheduled-transactions.md)
- [ADR-0007: Budget-Scoped Sharing and Unified Transaction Review](./adr/0007-budget-scoped-sharing-and-unified-transaction-review.md)
- [ADR-0008: Public REST API v1, PAT Security Ceiling, and Pruned-Tombstone Delta Sync](./adr/0008-public-api-v1-pat-security-ceiling-and-delta-sync.md)

### Throwaway Prototype & Research Reference Branches _(Never Merged)_

- **UI Prototypes:** `prototype/forecast-budget-grid` (`283fa99`), `prototype/transaction-rules-builder` (`dcacf1c`), `prototype/goals-and-loan-planner` (`d10fea9`), `prototype/cash-flow-and-dashboard` (`64e1b80`)
- **Primary-Source Research Audits:** `research/ynab-feature-audit`, `research/monarch-feature-audit`, `research/bank-sync-and-price-providers`

---

## Deferred Backlog (`Later`)

Capabilities intentionally deferred until after `v0.3`–`v0.7` core parity lands (not tracked as open GitHub issues yet):

- **Zero-Based Mode & Workspace UX:** **Age of Money**, **Budget Reset**, Auto-Assign quick helpers (`Assign by Category Group` / `Add Half`), full 35+ keyboard shortcut suite & resizable panels/columns, semicolon-delimited CSV & global drag-and-drop import.
- **Forecast Mode:** **Decade (10-Year) Calendar View**, category-level **Exclude from Budget** toggle, user-configurable alternative Forecast summary/cockpit layouts.
- **Transactions, Rules & Receipts:** Regex conditions in **Transaction Rules**, per-transaction **Activity Log**, pluggable/BYO **Receipt OCR**, inbound **Email-to-receipt** forwarding.
- **Bank Sync & Regional Adapters:** Tier-2 `BankSyncProvider` adapters (**Enable Banking** EU/UK PSD2, **Meu Pluggy** Brazil, **Akahu** NZ, **FinTS/HBCI** Germany), non-scraping **Amazon.com order enrichment**, **BYO AI** transaction enrichment & **BYO AI** financial advisor.
- **Wealth, Multi-Currency & Valuations:** Time-Weighted Return (TWR) & benchmark comparisons, per-tax-lot accounting (`FIFO`/`LIFO`/`Specific ID`), equity compensation (`RSU`/`ISO`/`NSO` vesting), **Massive** & **Alpha Vantage** market data adapters, SimpleFIN holdings extension, full multi-currency **Budget Accounts** and **Loan Accounts**, pluggable non-scraping property/vehicle valuation feeds (e.g., Zillow/KBB if a viable BYO-key API emerges).
- **Reports, Recurring & Dashboard:** **Treemap** chart, shareable progress image export, custom dual-period side-by-side chart overlays, provider statement due-date / minimum-payment metadata sync, automated **Weekly Recap** digest widget, freeform multi-column widget resizing.
- **Collaboration:** Optional SMTP email digests / webhooks / Web Push notifications, temporary expiring `Viewer` guest access, threaded transaction comments.
- **Migration & Ecosystem:** Mint / Actual Budget / Quicken / Copilot importers, full binary-attachment ZIP backup archives, **OAuth 2.0 (Auth Code + PKCE)**, **Outbound Webhooks**, and a **Built-in MCP Server** (Streamable HTTP layering onto `/api/v1`).

---

## Out of Scope (`Out`)

Capabilities explicitly ruled out of OpenBudget's roadmap and architectural posture:

- **Native mobile app (`apps/mobile`)** (deferred outside this roadmap; responsive mobile web in `apps/web` is in scope).
- **Hosted-only proprietary dependencies & commercial SaaS marketplaces** (Spinwheel Bill Sync, Credit Score widgets, Morningstar fund look-through/ratings, third-party human financial advisor marketplaces).
- **Fragile / closed third-party scraping or shut-down APIs** (DIY server-side bank browser-session scraping, bundled merchant scrapers, Yahoo Finance scraping, GoCardless Bank Account Data, Lunch Flow).
- **Incompatible domain shortcuts** (in-place mode toggle without **Fresh Start**, account-backed **Goals** inside **Zero-Based Mode**, YNAB Together Household Group / Group Manager override, per-account visibility ACLs inside a shared **Budget**, built-in `Credit Card Interest` system category, Line of Credit on-budget account type, custom payee logos, Geo Payees, Big-Box deep links, QIF file import, long-term multi-scenario retirement/Monte Carlo forecasting, and hand-maintained first-party API client SDKs).
