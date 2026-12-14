---
"web": patch
---

Editing a Scheduled Transaction's frequency without changing its next date now reanchors to that date's day of the month when the old anchor day no longer fits the new cadence (for example, changing a 1st-and-15th twice-a-month schedule on the 15th to monthly), while preserving month-end clamping across month-based frequency edits.
