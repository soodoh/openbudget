---
"web": minor
---

Add read-only reports to the Public API (`/api/v1`).

- `GET /api/v1/budgets/{budgetId}/reports/spending`, `.../income-expense` and `.../net-worth` take `start_month` and `end_month` (`YYYY-MM`, both required) and return the same totals as the in-app reports for that range.
- Each response carries the Budget's `currency` and `minor_unit_exponent`; every amount is an integer in minor units, never milliunits or floats.
- A `read` token can call all three. A Budget outside the token's scope, or one the owner has left, answers `404`; a missing, malformed or reversed range answers `400`.
- The endpoints are listed in `/api/v1/openapi.json`.
