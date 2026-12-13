---
"web": minor
---

Single-account Register CSV import now auto-detects Monarch Money Transactions CSV exports (`Date`, `Merchant`, `Category`, `Account`, `Original Statement`, `Notes`, `Amount`, `Tags`, plus optional `Owner`, `Hidden`, and `Id`), mapping `Merchant` to Payee, `Original Statement` to immutable Original Statement, `Notes` to memo, `Amount` to single signed amount, and `Id` (when present) to `importId`. The Register Import dialog also exposes an optional Original Statement column selector and shows a detected-preset indicator while keeping manual overrides and saved mapping presets unchanged.
