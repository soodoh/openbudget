---
"web": minor
---

Convert foreign-currency Holdings into the budget's currency with zero-key daily FX rates from Frankfurter (falling back to ExchangeRate-API), cached in `fx_rate_cache`. Foreign-currency Holdings show an FX badge with the applied rate, `OPENBUDGET_FRANKFURTER_BASE_URL` sets the instance's Frankfurter server, and a budget Owner can point a budget at its own server in the new **Settings > Market Data** page.
