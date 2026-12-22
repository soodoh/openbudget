---
"web": minor
---

`/api/v1` can create transactions in batches of up to 500. Sending an `import_id` again for the same account is reported as a duplicate instead of creating a second transaction, and Transaction Rules run on items that have one.
