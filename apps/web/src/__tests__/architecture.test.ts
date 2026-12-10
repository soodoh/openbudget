import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcRoot = join(import.meta.dirname, "..");
const servicesDir = join(srcRoot, "lib/services");

// Matches `insert(transaction)` and calls to an `insert*` helper that takes the
// `transaction` table as its first or second argument, e.g.
// `insertAll(tx, transaction, rows)`. `transaction\s*[,)]` keeps sibling tables
// such as `transactionTag` and `transactionSplit` out.
const LEDGER_INSERT = /\binsert\w*\(\s*(?:\w+\s*,\s*)?transaction\s*[,)]/g;

function countLedgerInserts(source: string): number {
	return source.match(LEDGER_INSERT)?.length ?? 0;
}

describe("architecture guardrails", () => {
	it("counts ledger transaction inserts, including through insert helpers", () => {
		expect(countLedgerInserts("tx.insert(transaction)")).toBe(1);
		expect(countLedgerInserts("db.insert( transaction )")).toBe(1);
		expect(countLedgerInserts("insertAll(tx, transaction, rows)")).toBe(1);
		expect(
			countLedgerInserts("insertAll(\n\ttx,\n\ttransaction,\n\trows,\n)"),
		).toBe(1);
		expect(countLedgerInserts("insertAll(tx, transactionTag, rows)")).toBe(0);
		expect(countLedgerInserts("tx.insert(transactionSplit)")).toBe(0);
	});

	it("uses canonical contract constants instead of inline enum literals in schema.ts", () => {
		const schemaSource = readFileSync(join(srcRoot, "db/schema.ts"), "utf8");
		const inlineEnums = [...schemaSource.matchAll(/enum:\s*\[/g)];
		expect(
			inlineEnums,
			"Import canonical enum tuples from ../lib/contracts/common instead of hardcoding enum arrays in schema.ts",
		).toHaveLength(0);
	});

	it("centralizes viewer write-role checks through requireWriteRole in services", () => {
		const offenders: string[] = [];
		for (const file of readdirSync(servicesDir)) {
			if (!file.endsWith(".ts") || file === "payee-service.ts") continue;
			const source = readFileSync(join(servicesDir, file), "utf8");
			if (/actorRole\s*[!=]==\s*["']viewer["']/.test(source)) {
				offenders.push(file);
			}
		}
		expect(
			offenders,
			"Use shared requireWriteRole from payee-service.ts instead of inline actorRole viewer checks",
		).toEqual([]);
	});

	it("does not add privileged defaults to BudgetRole parameters in services", () => {
		const actual: Record<string, number> = {};
		for (const file of readdirSync(servicesDir)) {
			if (!file.endsWith(".ts")) continue;
			const source = readFileSync(join(servicesDir, file), "utf8");
			for (const [, , role] of source.matchAll(
				/[(,]\s*\w+\s*:\s*BudgetRole\s*=\s*(["'])(owner|editor)\1/g,
			)) {
				const key = `${file}:${role}`;
				actual[key] = (actual[key] ?? 0) + 1;
			}
		}

		// Legacy editor defaults only. Shrink this list as callers start passing explicit roles.
		expect(actual, "Require callers to pass an explicit BudgetRole").toEqual({
			"account-balance-snapshot-service.ts:editor": 3,
			"account-service.ts:editor": 3,
			"scheduled-transaction-service.ts:editor": 5,
			"tag-service.ts:editor": 4,
			"transaction-service.ts:editor": 4,
		});
	});

	it("writes ledger transactions only from known save paths", () => {
		const actual: Record<string, number> = {};
		for (const file of readdirSync(srcRoot, { recursive: true })) {
			const path = String(file);
			if (!/\.tsx?$/.test(path) || path.startsWith("__tests__")) continue;
			const source = readFileSync(join(srcRoot, path), "utf8");
			const inserts = countLedgerInserts(source);
			if (inserts) actual[path] = inserts;
		}

		// Per-save hooks (Payee category learning, Transaction Rules) run only on the
		// paths that opt in. A new path fails here until you decide which hooks it runs,
		// then add it below with that decision.
		expect(
			actual,
			"New transaction save path: decide which per-save hooks it runs",
		).toEqual({
			// Create and edit: Payee learning on every qualifying save. Never
			// Transaction Rules: a manual register save keeps what was typed.
			"lib/services/transaction-service.ts": 1,
			// Posting a scheduled occurrence (auto-post or Enter Now): Payee
			// learning; no autofill and never Transaction Rules.
			"lib/services/scheduled-transaction-service.ts": 1,
			// Posted-row ingestion (file import, later Bank Sync): Transaction Rules
			// cascade, then the Payee fallback, on newly ingested rows only (callers
			// skip duplicates, so re-ingests never rerun them). Rows land Needs
			// Review, so no learning.
			"lib/services/posted-row-ingestion.ts": 1,
			// Starting Balance and Reconciliation Balance Adjustment: system rows, no hooks.
			"lib/services/account-service.ts": 1,
			// Fresh Start opening balances: system rows, no hooks.
			"lib/services/budget-service.ts": 1,
			// Convert to Transfer's created counterpart (import and retroactive
			// apply): the other side of a row the rules already ran on, so no
			// Transaction Rules and no Payee learning (it has no Payee).
			"lib/services/rule-transfer-counterpart.ts": 1,
			// Migration Import restore: rows are copied as the source holds them
			// into a new Budget, so no Transaction Rules and no Payee learning.
			"lib/migration/commit.ts": 1,
		});
	});
});
