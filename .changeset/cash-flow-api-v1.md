---
"web": minor
---

The Public API has a Cash Flow report: `GET /api/v1/budgets/{budgetId}/reports/cash-flow` returns the same flows and totals as the in-app report, in integer minor units. It takes `preset` or `start_date` and `end_date`, `grouping`, and the report's `filters` as JSON.
