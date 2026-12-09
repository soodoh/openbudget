---
"web": minor
---

Add Personal Access Tokens and the first Public API endpoint, `GET /api/v1/user`.

- Account Settings → Personal Access Tokens (open it from the user menu) creates `ob_pat_…` tokens with a name, `Read only` or `Read & Write` capability, a scope of all your Budgets or specific ones, and an expiry of 30 days, 90 days, 1 year or never. The secret is shown once, with a copy button. Only its SHA-256 digest and a short display prefix are stored.
- The active tokens table shows each token's name, prefix, capability, scope, last use and expiry, with one-click Revoke that takes effect on the next API call.
- `/api/v1` authenticates with `Authorization: Bearer ob_pat_…` and answers `401` for a missing, malformed, unknown, expired or revoked token. Creating, listing and revoking tokens requires a signed-in session and refuses bearer tokens.
