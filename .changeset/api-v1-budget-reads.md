---
"web": minor
---

Add Budget reads and generated docs to the Public API (`/api/v1`).

- `GET /api/v1/budgets` lists the Budgets a Personal Access Token can reach, and `GET /api/v1/budgets/{budgetId}` returns one. Each Budget carries its `currency` and `minor_unit_exponent`; amounts on `/api/v1` are integers in minor units, never milliunits.
- Every Budget request checks the token's scope and the owner's current Budget Role. A Budget outside the scope, or one the owner has left, answers `404` straight away, without revoking the token. Read-only tokens, and owners who are Viewers, can't call write endpoints.
- `GET /api/v1/openapi.json` serves an OpenAPI 3.1 document generated from the endpoints' schemas, and `GET /api/v1/docs` serves an interactive explorer. The Personal Access Tokens page links to both.
- Internal `/api/...` routes now refuse any request that presents a bearer token, even alongside a session cookie. Personal Access Tokens work only on `/api/v1`, so they can't reach token management, Budget members, Budget deletion or Bank Connections.
- Every `/api/v1` error, including `401` and the rate limiter's `429`, now answers `{"error": {"code": "…", "message": "…"}}` instead of `{"error": "…"}`, and `GET /api/v1/user` answers `404` instead of `{"data": null}` when the profile is missing. The per-token rate limit and CORS allowlist apply to every `/api/v1` endpoint, and the OpenAPI document lists `429` on each operation.
