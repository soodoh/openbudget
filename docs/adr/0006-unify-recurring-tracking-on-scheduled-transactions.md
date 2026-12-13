# Unify Recurring Tracking on Scheduled Transactions

OpenBudget models recurring bills, subscriptions, income, and transfers directly on top of **Scheduled Transactions** rather than introducing a separate merchant-keyed recurring entity, adding a per-schedule `autoPost` flag, `Active`/`Paused`/`Ended` lifecycle states, and confirmation-gated occurrence status tracking to power both the account register and the Recurring Calendar/List surface.

## Considered Options

- **Separate merchant-keyed Recurring model (Monarch-style)**: Rejected because it duplicates schedule entry alongside **Scheduled Transactions**, forces a one-recurring-item-per-**Payee** ceiling (breaking households with multiple subscriptions or accounts at the same merchant), and splits upcoming-bill warnings from register forecasting.
- **Treat auto-posted Scheduled Transactions as immediately Paid**: Rejected because auto-posting an unapproved register entry on its due date does not prove the payment actually cleared; marking unconfirmed auto-posts as Paid hides missed or failed payments and defeats the purpose of a bill-status calendar.

## Consequences

- **Single source of truth with multi-schedule Payees**: Creating, pausing, ending, or editing a schedule in either the register or the Recurring page updates the same **Scheduled Transaction**, and any **Payee** can own multiple independent schedules (e.g., separate Apple or Amazon subscriptions).
- **Variable bills stay safe via `autoPost`**: Fixed bills and paychecks default to `autoPost: true`, while variable bills (such as utilities) can opt into `autoPost: false` so they appear on the Recurring Calendar and match incoming transactions without injecting stale guessed amounts into the ledger.
- **Confirmation-gated Paid status**: A monthly occurrence shows as **Paid as expected** or **Paid (amount changed)** only once linked to a cleared or user-approved ledger transaction (via **Transaction Match**, manual approval, or ±7-day **Payee** matching); an unapproved, uncleared auto-post remains **Upcoming / Due**, shown as **Due / Awaiting confirmation**, until confirmed, and past-due unconfirmed occurrences flag as **Missed / Past due**.
- **User overrides beat automatic resolution** (amended for #194): an **Occurrence Link** is a further Paid path, resolving an occurrence to the linked transaction ahead of **Transaction Match** and **Payee** matching, with the same confirmation gate. A **Skipped Occurrence** shows as **Skipped**, a status beside Paid, Upcoming / Due and Missed, and never as Missed. Both are recorded on the occurrence, beside posted occurrences.
- **Enter Now on any occurrence** (amended for #195): **Enter Now** posts a reviewed ledger transaction dated on any unresolved occurrence, past or future, and records it as posted. Only entering the schedule's `nextDate` advances it; entering another occurrence leaves `nextDate` alone, which later steps over it. A posted occurrence whose ledger row was deleted is Missed again and can be entered afresh.
- **Lifecycle preservation & Fresh Start hygiene**: `Paused` and `Ended` **Scheduled Transactions** retain historical links in **All Recurring** without generating future occurrences, and **Fresh Start** copies only `Active` schedules.
- **Local auto-detection feeds the same pipeline**: Deterministic local cadence scanning over historical transactions proposes candidates that promote directly into **Scheduled Transactions** (with persistent dismissal per pattern).
