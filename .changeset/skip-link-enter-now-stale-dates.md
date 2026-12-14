---
"web": patch
---

Make Skip, Link and Enter Now on a Recurring schedule agree on which dates are occurrences: a date a cadence edit left off the schedule on or after its next date is now refused as not an occurrence by all three, instead of Skip and Link accepting it (and a Link there dropping the live Link that held the transaction), and a stale posted date whose ledger row is still live reports it has already been posted.
