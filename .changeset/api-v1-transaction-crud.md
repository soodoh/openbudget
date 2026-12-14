---
"web": minor
---

Add single-transaction CRUD to `/api/v1` (`GET/POST/PATCH/DELETE /budgets/:budgetId/transactions`) with splits, transfers, Review Queue defaults (`needs_review` unless `reviewed` is passed), opt-in `apply_rules`, account/date/category/review-status filters, Delta Sync, and a `409 transaction_reconciled` lock on reconciled rows unless `allow_reconciled_override` is passed.
