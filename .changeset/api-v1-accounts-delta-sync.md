---
"@openbudget/web": minor
---

Manage accounts over `/api/v1`: list, create and update them, and record account balance snapshots in integer minor units. The account list supports Delta Sync: `?since_revision=<n>` returns `{ data, deleted_ids, revision }`, and answers `410` with `cursor_expired` once pruning has removed the deletes the cursor needs. The new endpoints are in `/api/v1/openapi.json`.
