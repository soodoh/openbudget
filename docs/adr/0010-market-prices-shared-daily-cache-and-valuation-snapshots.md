# Market Prices from a Shared Daily Cache, with Net Worth Read from Valuation Snapshots

Market-priced **Holdings** are valued from `market_price_cache`, which services read synchronously, as they do **FX Rates** (ADR-0009). `PriceRefreshService` fills it, run by an in-process daily scheduler and by **Refresh Prices**, with each **Budget**'s own provider API keys, sealed in the credential vault (ADR-0004). Each run then writes the day's `valuation` **Account Balance Snapshot** of every open `Holdings`-mode **Investment Account**, and Net Worth reads an account's latest snapshot on or before each completed month's end. Its last point, `Today`, is the live valuation instead, the same one account balances show.

Three rules decide what a price means:

- **`price_date` is the Budget's valuation date**, not the trading day, so weekends and holidays do not cause a refetch. The provider's own day is kept in `provider_date`.
- **Rows are shared by every Budget on the instance.** Unlike a custom Frankfurter server, the providers' addresses are fixed, so no Owner can change the prices another Budget is valued with, and a symbol held in two Budgets is fetched once.
- **A price keeps the currency its provider quotes.** When that is not the Holding's quote currency, valuation converts it with the cached FX Rates. Tiingo's end-of-day endpoint names no currency, and besides US securities it lists Chinese ones in yuan and Hong Kong dollars, all with all-digit tickers. Those are never asked of it, so the prices it gives are US dollars: `SAP` held in EUR gets the New York listing's dollar price converted to euros, never a dollar figure read as euros. A symbol held only in other currencies is therefore asked of Twelve Data first when both are enabled.

Bank Sync also stores the price an institution reports for each synced **Holding**, so an account linked through Plaid has a value without a market data API key. These rows break the sharing rule on purpose: an Owner brings their own Plaid credentials, and a sandbox Item reports any price they like. Each row is therefore keyed by the Holding's `external_holding_id` instead of its ticker and prices only that Holding. That also prices positions with no ticker, such as a 401(k)'s collective trusts. `price_date` is the day the institution says the price is from. The most recent price wins, a **Market Data Provider**'s wins a tie, and an institution price no newer than a cached market price is not stored. Refresh Prices still asks the providers for these symbols.

## Considered Options

- **Caching an institution's price under its ticker**: Rejected because every Budget on the instance would then be valued with it.

- **Reading a price as the Holding's own currency**: Rejected because it misvalues a foreign-currency Holding by the whole exchange rate, with nothing on screen to show it.
- **Rounding prices to minor units in the cache**: Rejected because a coin worth less than a cent would be worth nothing. Prices stay exact decimals, and a valuation rounds once, at the end.
- **A month-end point for the current month of Net Worth, from its latest snapshot**: Rejected in the app because it dates a balance in the future and can disagree with the sidebar. `/api/v1` still has it, because its response has one point per month and no way to mark one as today's.
- **Zero, or the ledger balance, for months before an account's first snapshot**: Rejected because either would draw a jump that never happened. Those months keep the live valuation, as every month did before snapshots existed.

## Consequences

- A price fetched before the market closes is not refetched that day; the next day's refresh has the close.
- A failed run is retried with the Bank Sync backoff (15 minutes, doubling up to a day), and only for symbols still missing, so a provider's rate limit spreads a large portfolio over several runs.
- With `OPENBUDGET_SYNC_SCHEDULER_ENABLED=false`, prices and snapshots update only through Refresh Prices. The external cron trigger runs Bank Sync only.
- The snapshot of a day replaces one entered by hand for the same day and account.
- A snapshot is written even when some Holdings have no price or FX Rate yet, and leaves them out as the account's balance does. An account whose prices start arriving later therefore shows a rise in Net Worth on that day.
- The daily refresh skips closed accounts, so closing a `Holdings`-mode account, or switching a closed one to `Holdings`, writes its final snapshot. Net Worth leaves a closed account out from its closure date on, so that snapshot only shows in history once the account is reopened.
