---
"web": minor
---

Add category targets, Auto-Assign, and scheduled transactions:

- Add category target CRUD (`monthly_funding`, `refill_up_to`, `balance`, `balance_by_date`, `debt_payoff`) with inline progress indicators in the budget grid and inspector.
- Add deterministic 7-strategy Auto-Assign preview and atomic batch apply (`underfunded`, `assigned_last_month`, `spent_last_month`, `average_assigned`, `average_spent`, `reset_assigned`, `reset_available`) with stale-state conflict detection.
- Add recurring scheduled transactions (`once`, `daily`, `weekly`, `biweekly`, `monthly`, `yearly`, `custom_days`) with month-end/leap-year clamping, register drawer controls (Enter Now / Skip / Edit / Delete), and upcoming-shortfall warnings in the budget grid.
