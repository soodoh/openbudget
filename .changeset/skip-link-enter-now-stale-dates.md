---
"web": patch
---

Fix Skip, Link and Enter Now on a Recurring schedule disagreeing about dates a cadence edit left off the schedule on or after its next date: all three refuse such a date as not an occurrence (Skip and Link used to accept it, and a Link there dropped the live Link holding the transaction), and a stale posted date whose ledger row is still live reports it has already been posted.
