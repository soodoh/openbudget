---
"web": patch
---

Every public API `PATCH` request that changes nothing now answers `400 invalid_request`: an empty body, one with only unrecognised fields, or a transaction update with only `allow_reconciled_override`. This applies to accounts, payees, tags, transactions, targets and scheduled transactions, which used to answer as though the update had worked. Send at least one field to change.
