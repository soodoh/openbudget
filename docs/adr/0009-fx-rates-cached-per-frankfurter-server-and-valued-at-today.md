# FX Rates Cached per Frankfurter Server and Valued at Today's Rate

Foreign-currency **Holdings** are converted into the **Budget**'s currency with **FX Rates** from `fx_rate_cache`, which services read synchronously; `FxRateService.refreshBudgetRates` fills it from the network first, called by every service method that returns a valuation for an API response. The cache is keyed by `(custom_frankfurter_base_url, base_currency, quote_currency, rate_date)`, not the spec's `(base_currency, quote_currency, rate_date)`: rows fetched from the instance's servers carry `''` and are shared by every budget that uses them, while a budget whose Owner points it at its own Frankfurter server (`Settings > Market Data`) writes only rows carrying that server's URL, including the ExchangeRate-API fallback rates fetched for it. Such a budget reads its own rows first and falls back to the shared rows, marked stale, only when its server has never supplied the pair. Holdings are valued at the budget's today: `rate_date` is the valuation date, and the provider's own date (an earlier working day on weekends and before the ECB publishes) is kept in `provider_date` for display.

## Considered Options

- **One shared row per pair and day**: Rejected because any budget's Owner could then set the rates every other budget on the instance is valued with by pointing their budget at a server they control, and a changed server would be ignored until the next day.
- **No cache for custom-server budgets**: Rejected because every page load would then make outbound requests, and the budget would have no last rate to fall back to when its server is down.
- **Historical rates per Net Worth month**: Deferred. The Frankfurter adapter and `ensureRates` accept a `YYYY-MM-DD` day, but valuations are not recorded over time, so Net Worth holds a Holdings-mode account flat at today's value across a range. Historical conversion belongs with the daily valuation snapshots of the Market Data refresh slice (since added: ADR-0010).

## Consequences

- The instance operator's `OPENBUDGET_FRANKFURTER_BASE_URL` is trusted: changing it does not discard the shared rows already cached for today.
- A latest rate fetched before the ECB publishes is not refetched later that day; it is shown with the working day it is for.
- Services that value Holdings for a response are async (`InvestmentService`, `AccountService.loadAll`/`load`, `ReportService.getNetWorth`, `DashboardService.getDashboard`), while `AccountService.list`/`getById` stay synchronous, read only the cache, and can run inside a transaction.
