---
"web": minor
---

The JSON export is now a versioned, portable, metadata-only backup.

- The file starts with `formatVersion: 2`, `exportedAt` and `appVersion`, followed by the budget data.
- User references (`createdBy`, `reviewerId`) and Bank Sync links (`bankConnectionId`, provider transaction ids, match snapshots) are removed from every row. Bank Connections, links, Pending Transactions, tombstones, memberships and Personal Access Tokens are never included.
- JSON export is refused while Hide Amounts is on, the same as the CSV exports, and the JSON button is disabled with them.
- The Export settings label the file "Backup (JSON)" and list what it leaves out: secrets, Bank Connections, memberships and binary Attachments.
