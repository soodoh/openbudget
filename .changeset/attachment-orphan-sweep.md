---
"web": minor
---

Add an orphan sweep that keeps Attachment storage in line with the database after a crash or an interrupted delete.

- Every 24 hours (waiting one interval after startup before the first run), it deletes every file still queued for deletion and every file with no Attachment that is older than 1 hour. A file it cannot delete is logged and retried on the next run.
- `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS` sets how often it runs (`0` turns it off), and `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS` sets how old a file must be before it counts as an orphan.
