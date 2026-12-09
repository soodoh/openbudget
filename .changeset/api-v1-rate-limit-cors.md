---
"web": minor
---

Rate-limit and CORS-allowlist the Public API (`/api/v1`).

- Each Personal Access Token gets its own sliding 60-second request budget: `OPENBUDGET_API_RATE_LIMIT_PER_MIN` (default `300`, `0` turns it off). A token over its limit gets `429 Too Many Requests` with `Retry-After`, and every response to a rate-limited token carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`.
- `OPENBUDGET_API_CORS_ORIGINS` is a comma-separated allowlist of origins for browser-based companion apps. `/api/v1` answers preflight and adds `Access-Control-Allow-Origin` only for listed origins; the app's own session routes are unaffected.
- Both settings are documented in the self-hosting guide.
