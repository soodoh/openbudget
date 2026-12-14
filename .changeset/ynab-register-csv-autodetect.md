---
"web": minor
---

Auto-detect YNAB Register CSV exports in single-account Register Import, sharing one CSV column-detection and preset-recognition module between `ImportService` and the Register Import dialog, selecting split `Outflow` / `Inflow` mode with a detected-preset indicator, and parsing `$0.00` unused amount cells and formatted currency amounts across all supported currencies.
