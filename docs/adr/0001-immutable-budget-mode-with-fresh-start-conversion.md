# Immutable Budget Mode with Fresh Start as the Conversion Bridge

A **Budget** chooses its **Budget Mode** (**Zero-Based Mode** or **Forecast Mode**) at creation time and cannot switch modes in place. Users who want to move an existing budget to the other mode use **Fresh Start**, which preserves the original **Budget** as an archive and creates a new **Budget** in the target mode seeded from current open accounts, opening balances, categories, payees, scheduled transactions, saved **Focused Views**, and import mappings.

## Considered Options

- **In-place mode toggle in Budget Settings**: Rejected because the two engines have incompatible historical invariants. **Zero-Based Mode** simulates cumulative month-by-month envelope **Rollover** and **Credit Card Payment Category** cash shifting from the very first historical transaction; enabling it retroactively over years of unbudgeted **Forecast Mode** history produces a corrupted **Ready to Assign** and broken card payment envelopes. Conversely, converting in place to **Forecast Mode** would leave orphaned **Credit Card Payment Categories** and uncategorized historical inflows with no income categories.
- **No conversion path (manual recreate only)**: Rejected because users migrating from Monarch or YNAB — or experimenting with the other philosophy — need a low-friction way to carry over their accounts, balances, categories, payees, and recurring schedules without re-entering setup data.

## Consequences

- Planning engines, queries, and invariants can assume a single **Budget Mode** across a **Budget**'s entire transaction history.
- Switching between **Category Layout** and **Flex Layout** inside **Forecast Mode** remains instant and in-place because both layouts share the same **Forecast Mode** math.
- **Fresh Start** becomes a first-class workflow in both modes, handling mode-specific transforms cleanly (dropping or creating **Credit Card Payment Categories** and income **Category Groups** at the new start month). Saved **Focused Views** keep their names and order, and include only the **Categories** carried into the new **Budget**. A view with no surviving **Categories** matches no rows.
