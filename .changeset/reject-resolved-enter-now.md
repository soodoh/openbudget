---
"web": patch
---

Reject Enter Now (`postOccurrence`) with 409 when an occurrence is already resolved by automatic Transaction Match or Payee matching, sharing `RecurringService`'s global resolution logic so stale tabs cannot post duplicate transactions.
