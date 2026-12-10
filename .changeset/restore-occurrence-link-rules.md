---
"web": patch
---

Restoring a JSON backup now blocks an Occurrence Link the app could never have made: two occurrences linking the same transaction, or a Link to a transaction posted from a Scheduled Transaction. The Link action refuses the same cases through one shared rule.
