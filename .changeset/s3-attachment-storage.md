---
"web": minor
---

Store Attachments in an S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, Backblaze B2) instead of the data volume.

- Set `OPENBUDGET_STORAGE_DRIVER=s3` with `OPENBUDGET_S3_BUCKET`, `OPENBUDGET_S3_REGION`, `OPENBUDGET_S3_ACCESS_KEY_ID` and `OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE`. `OPENBUDGET_S3_ENDPOINT` and `OPENBUDGET_S3_FORCE_PATH_STYLE` are optional. Startup names every missing setting.
- The secret access key is read from a file like every other secret; `OPENBUDGET_S3_SECRET_ACCESS_KEY` and `S3_SECRET_ACCESS_KEY` are refused, even with `local` selected. With `s3`, `S3_SESSION_TOKEN` and `AWS_SESSION_TOKEN` are refused too.
- Objects stay private and downloads still stream through the signed-in app. Back up the bucket together with `sqlite.db`.
- `local` (the default) is unchanged.
