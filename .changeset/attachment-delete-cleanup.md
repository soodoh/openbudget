---
"web": minor
---

Delete transaction Attachments, and remove their files from storage whenever an Attachment, a transaction or a Budget is deleted.

- `Owner` and `Editor` can delete an Attachment with `DELETE /api/budgets/<budget ID>/attachments/<attachment ID>`. A `Viewer` gets `403`.
- Every path that deletes transactions removes their Attachments' files once the database change is saved: deleting one or many transactions, unpairing a transfer, undoing a Transaction Rule apply, a Balance Only Bank Sync dropping its adjustment, and deleting a Budget.
- If a file cannot be deleted right away, it stays queued in the database and is retried the next time the queue is drained. Each drain deletes at most 25 files; the rest wait for the next drain. A Fresh Start keeps the archived Budget's Attachments.
