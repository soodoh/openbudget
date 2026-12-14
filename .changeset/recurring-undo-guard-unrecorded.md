---
"web": patch
---

Keep `nextDate` unchanged when undoing a Recurring Skip or Occurrence Link before `nextDate` if an unrecorded cadence occurrence (such as a manual `nextDate` jump or a deleted Link) lies in between, so auto-post catch-up and register advancement do not re-open skipped-over dates.
