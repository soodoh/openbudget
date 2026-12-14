---
"web": patch
---

Keep `nextDate` unchanged when undoing a Recurring Skip or Occurrence Link before `nextDate` if an unresolved cadence occurrence (such as one jumped over by a manual `nextDate` edit or a Link whose transaction was deleted) lies in between, so auto-post catch-up and register advancement do not re-open skipped-over dates.
