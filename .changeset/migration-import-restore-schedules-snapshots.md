---
"web": minor
---

Restoring an OpenBudget JSON backup now brings back Scheduled Transactions and Account Balance Snapshots.

- Scheduled Transactions keep their splits, Tags, transfers, status, next date and autoPost. Their posting history (including skipped and linked occurrences) and each posted transaction's link to its schedule come back too, so after the restore a schedule keeps posting from where it left off and never posts an occurrence twice.
- Account Balance Snapshots are restored for every account, with the date each was recorded.
- The JSON backup has a new `formatVersion` and includes both (`scheduledTransactionOccurrences` and `accountBalanceSnapshots`). Older backups still restore; their Scheduled Transactions come back without a posting history, and the preview warns about it. An OpenBudget from before this change refuses the new file as coming from a newer version. The import preview counts both sections and no longer warns that Scheduled Transactions are skipped.
- Restore refuses a Scheduled Transaction, or a split line of one, that transfers to its own account.
