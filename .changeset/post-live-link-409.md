---
"web": patch
---

Posting a Recurring occurrence that already has a live Link now fails with a 409 instead of silently replacing the Link, so one transaction can no longer pay two occurrences. Skipped occurrences stay visible on Paused and Ended schedules.
