# Coding Standards

Review-time architectural and design standards for OpenBudget (`apps/web`). Mechanical checks (formatting, import rules, commit conventions, TypeScript types, and Drizzle migration integrity) live in `biome.json`, `commitlint.config.ts`, `tsconfig.json`, and `db:check` rather than here.

## Thin API Routes, Authoritative Services

- Keep API route handlers (`apps/web/src/routes/api/`) focused on transport concerns: authenticate the session/budget membership, validate request shape once with Zod, delegate RBAC and domain invariants to a single service call, and map service errors to HTTP status codes.
- Enforce role permissions and cross-mode invariants inside services (`apps/web/src/lib/services/`) so API routes, background jobs, and tests share one enforcement path. Bank Sync services live in `apps/web/src/lib/bank-sync/` (Bank Connections, account links, Pending Transactions, Unmatch, Unlink) and enforce RBAC there in the same way. **Migration Import** lives in `apps/web/src/lib/migration/` (source adapters, preview, single-transaction commit); see its `README.md`.
- When a service enforces `Owner`/`Editor` write RBAC, pass `readOnly={isViewer}` through every child component that renders mutation controls and verify the `Viewer` render state in component tests.

## Single Source of Truth for Shared Domain Rules

- Share cross-service guards (such as `requireBudget` and `requireWriteRole` in `payee-service.ts`, and `requireZeroBasedMode` in `budget-mode-guard.ts`) instead of repeating budget lookup, role, and mode checks across services.
- Keep canonical domain enums, validation helpers, and display labels in `apps/web/src/lib/contracts/common.ts` and consume them across services and UI components instead of hardcoding mode/kind ternaries. The architecture test (`apps/web/src/__tests__/architecture.test.ts`) enforces mode/layout/hide display labels and the uncategorized-label ternary; review covers the rest.
- Extract a shared UI component when two or more views render the same domain control (such as `BudgetModeSelector`).
- When a feature has a preview or dry-run path and an apply path (such as Transaction Rule previews, X-Ray, and retroactive apply), derive both outcomes from one function so the preview never shows a change that apply won't write.
- Migration Import validation (`apps/web/src/lib/migration/validate.ts` and source adapters) is another path that must reuse the owning service's rules. Validate imported rows with the service's contract schema or pure predicate from `apps/web/src/lib/contracts/*` (such as `upsertTargetInput`), extract a rule that lives only inside a service into `lib/contracts/*` before using it, and apply the same Budget Mode gate against the IR's mode. Don't copy a service rule into the import path; see `apps/web/src/lib/migration/README.md`.

## Domain Vocabulary & Intentional Extension Seams

- Match canonical terms from `GLOSSARY.md` across code symbols, error messages, UI copy, and tests; honor architectural boundaries in `docs/adr/`.
- Extension hooks explicitly specified by an ADR or roadmap spec (for example `FreshStartHooks`) are intentional seams, not speculative generality, when tied to a documented downstream spec.
