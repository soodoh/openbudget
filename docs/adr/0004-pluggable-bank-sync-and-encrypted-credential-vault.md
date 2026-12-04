# Pluggable Bank Sync Adapters and Encrypted Credential Vault

Automated bank sync in `apps/web` is implemented behind a pluggable `BankSyncProvider` adapter interface (shipping with **SimpleFIN Protocol v2**, **Teller**, and **BYO Plaid** first, with regional adapters following on the same contract), storing all provider credentials encrypted at rest in SQLite via AES-256-GCM keyed by a dedicated `OPENBUDGET_ENCRYPTION_KEY` environment variable, and executing scheduled syncs through a lightweight SQLite-backed in-process scheduler with no inbound webhook requirement.

## Considered Options

- **DIY server-side browser-session scraping (with or without BYO AI browser driving)**: Rejected because major US institutions enforce 10–30 minute session timeouts, step-up MFA, and enterprise bot detection (Akamai/Shape/Cloudflare), some accounts (such as Apple Cash) have no web portal at all, and letting a non-deterministic LLM operate inside authenticated banking sessions introduces severe security, reliability, and maintenance risks.
- **Deriving credential encryption from `BETTER_AUTH_SECRET`**: Rejected because rotating the auth session secret would silently corrupt stored **Bank Connection** credentials (and vice versa), and a dedicated versioned `OPENBUDGET_ENCRYPTION_KEY` keeps bank-sync secret custody explicit and rotatable.
- **Inbound provider webhooks or an external job queue (Redis/BullMQ)**: Rejected because self-hosted OpenBudget instances routinely run inside a single container on a LAN/NAT without public HTTPS ingress or external queue services.

## Consequences

- Provider adapters encapsulate both date-window polling (SimpleFIN, Teller, Enable Banking) and cursor-based incremental sync (Plaid `/transactions/sync`) behind opaque per-connection `syncState`, and **Bank Connections** stay cleanly disabled until `OPENBUDGET_ENCRYPTION_KEY` is configured.
- **SimpleFIN** supports any SSRF-validated HTTPS SimpleFIN Protocol v2 server URL (not only `beta-bridge.simplefin.org`), enabling self-hosted or third-party SimpleFIN bridges without custom adapters.
- Multi-replica or cron-managed deployments can set `SYNC_SCHEDULER_ENABLED=false` to disable the in-process loop and invoke the same idempotent SQLite-locked sync runner via external cron; gaps lacking aggregator support (such as iOS FinanceKit for Apple Card/Apple Cash or email receipt parsers for Venmo/PayPal) integrate via OpenBudget's Public Ingestion API rather than fragile server-side scrapers.
