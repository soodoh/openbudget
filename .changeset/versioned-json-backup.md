---
"web": minor
---

The JSON export is now a versioned, portable, metadata-only backup.

- The file starts with `formatVersion: 2`, `exportedAt` and `appVersion`, followed by the budget data.
- User references (`createdBy`, `reviewerId`) and the transaction's `bankConnectionId` are removed. Bank Sync history (provider transaction ids, match and transfer-pair state) is kept, so a restored Budget still skips already-synced rows, recognizes Balance Sync Adjustments and can Unmatch or Unlink.
- The Budget's synced-transaction tombstones are exported as `syncedTransactionTombstones`, so deleted synced rows don't come back after a restore.
- Bank Connections, links, Pending Transactions, Delta Sync tombstones, memberships and Personal Access Tokens are never included.
- JSON export is refused while Hide Amounts is on, the same as the CSV exports, and the JSON button is disabled with them.
- The Export settings label the file "Backup (JSON)" and list what it leaves out: secrets, Bank Connections, memberships and binary Attachments.
