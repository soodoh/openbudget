---
"web": minor
---

Add to Recurring and persistent Dismiss for Detected Recurring candidates: Owners and Editors can promote a candidate into a Scheduled Transaction with an editable frequency and `autoPost`, or dismiss its pattern fingerprint (stored in the new `recurring_detection_dismissal` table, idempotent per Budget) so it never resurfaces. Viewers see the tab without actions and the new `POST /recurring/detected/promote` and `/dismiss` endpoints reject their writes.
