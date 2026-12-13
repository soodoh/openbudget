# Pluggable External Storage for Transaction Attachments

Transaction **Attachments** (images and PDFs) are stored outside the SQLite database behind a pluggable `AttachmentStorage` interface, defaulting to the local filesystem (`${DATA_DIR}/attachments/<budgetId>/<attachmentId>`) with an optional S3-compatible backend (AWS S3, Cloudflare R2, MinIO, Backblaze B2) enabled via environment configuration. SQLite stores only attachment metadata (`transaction_attachment`), and every file read or write is authorized through budget-scoped RBAC API routes rather than public storage URLs.

## Considered Options

- **SQLite BLOBs inside `sqlite.db`**: Rejected because multi-megabyte receipt photos and PDFs rapidly bloat the single SQLite file, degrade page-cache locality and WAL checkpoint performance, slow routine migrations/vacuums, and prevent offloading binary assets to object storage in larger or multi-replica deployments.
- **Local filesystem only (no storage abstraction)**: Rejected because self-hosters deploying on ephemeral container filesystems, Kubernetes, or object-storage-backed setups need a clean S3-compatible escape hatch without rewriting application services.
- **Hosted-only object storage or direct public bucket URLs**: Rejected because OpenBudget must work zero-config out of the box in a single self-hosted Docker container (using the existing `/app/apps/web/data` volume), and financial receipts must never be exposed via unauthenticated URLs.

## Consequences

- Zero-config self-hosted deployments work immediately with no extra services, storing attachments alongside `sqlite.db` on the mounted data volume while keeping the database lean.
- Instance backups of the data volume must include the attachments directory (or configured S3 bucket) alongside `sqlite.db`; **Budget Backups** (JSON) remain lightweight and metadata-only unless an explicit archive export is requested.
- Deletion of an **Attachment**, transaction, or **Budget** must cascade cleanup to the backing storage driver, paired with an idempotent orphan-sweep task to handle crashed writes or interrupted deletes.

## Storage cleanup after a delete

A trigger on `transaction_attachment` queues the storage key of every deleted Attachment row, including rows removed by an FK cascade, in `attachment_storage_deletion`. After the delete commits, the queue is drained: `AttachmentService.delete`, `syncConnection`, and each API route whose write can remove Attachments (wrapped in `withAttachmentCleanup`). The ledger services stay synchronous, so these routes drain after the service call instead of inside it. This is an accepted exception to "Thin API Routes, Authoritative Services". Each drain deletes at most 25 keys, oldest first, so no request waits on a large backlog. Keys a drain skips stay queued; a key it fails to delete stays queued but moves to the back, so keys that keep failing cannot block newer ones. The orphan sweep (`sweepAttachmentStorage`, run every `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS`, waiting one interval after startup before the first run) catches anything a drain does not reach: it drains the whole queue, then deletes every stored file with no row that is older than a grace period, using only `listKeys` and `delete`. A key the driver keeps refusing to delete is logged and retried by every sweep, with no limit.
