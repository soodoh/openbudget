---
"web": minor
---

Cap report month ranges at 60 months, counting both end months, on the server.

- The in-app report endpoints (`/api/budgets/{budgetId}/reports/spending-breakdown`, `income-expense` and `net-worth`) answer `400` with an `error` message for a longer range.
- The `/api/v1` report endpoints answer `400 invalid_request` with `query.end_month: must be within 60 months of start_month`. The limit is stated in `/api/v1/openapi.json`.
- Ranges of exactly 60 months still succeed. The Reflect page already enforced this limit in the browser, with the same message.
