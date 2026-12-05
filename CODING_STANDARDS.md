# Coding Standards

Review-time architectural and design standards for OpenBudget (`apps/web`). Mechanical checks (formatting, import rules, commit conventions, TypeScript types, and Drizzle migration integrity) live in `biome.json`, `commitlint.config.ts`, `tsconfig.json`, and `db:check` rather than here.

## Thin API Routes, Authoritative Services

- Keep API route handlers (`apps/web/src/routes/api/`) focused on transport concerns: authenticate the session/budget membership, validate request shape once with Zod, delegate RBAC and domain invariants to a single service call, and map service errors to HTTP status codes.
- Enforce role permissions and cross-mode invariants inside services (`apps/web/src/lib/services/`) so API routes, background jobs, and tests share one enforcement path.

## Single Source of Truth for Shared Domain Rules

- Share cross-service guards (such as `requireBudget` and `requireZeroBasedMode` in `budget-mode-guard.ts`) instead of repeating budget lookup and mode checks across services.
- Keep canonical domain enums, validation helpers, and display labels in `apps/web/src/lib/contracts/common.ts` and consume them across services and UI components instead of hardcoding mode/kind ternaries.
- Extract a shared UI component when two or more views render the same domain control (such as `BudgetModeSelector`).

## Domain Vocabulary & Intentional Extension Seams

- Match canonical terms from `GLOSSARY.md` across code symbols, error messages, UI copy, and tests; honor architectural boundaries in `docs/adr/`.
- Extension hooks explicitly specified by an ADR or roadmap spec (for example `FreshStartHooks`) are intentional seams, not speculative generality, when tied to a documented downstream spec.
