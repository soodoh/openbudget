---
"web": minor
---

Add transaction Attachments to the API: upload, list and download image and PDF Attachments on a transaction.

- Files are stored on the data volume under `attachments/<budget ID>/<attachment ID>`, next to `sqlite.db`; SQLite keeps only their metadata. Back up the whole volume.
- Only JPEG, PNG, WebP, HEIC and PDF files are accepted, detected from their contents rather than their name or declared type.
- `OPENBUDGET_ATTACHMENT_MAX_BYTES` (default 10 MiB) and `OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION` (default 5) set the limits. `OPENBUDGET_STORAGE_DRIVER` accepts only `local` for now.
- `Owner` and `Editor` can upload; every member can list and download.
