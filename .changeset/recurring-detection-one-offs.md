---
"web": minor
---

Detected Recurring now finds more patterns:

- A bill whose amount varies is still detected when a one-off charge from the same payee, such as a reconnection fee, falls between the bills. Detection leaves out at most one such charge for every six bills.
- A scheduled transaction hides a detected pattern only when their frequencies match. A yearly $9.99 schedule no longer hides a monthly $9.99 charge.
