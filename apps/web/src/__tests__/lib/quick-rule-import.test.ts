import { beforeEach, describe, expect, it } from "vitest";
import {
	quickRuleDraft,
	quickRuleSource,
	suggestStatementToken,
} from "@/components/rules/quick-rule-draft";
import * as schema from "@/db/schema";
import { ImportService } from "@/lib/services/import-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** A Quick Rule saved from a register rename renames the next import. */
describe("Quick Rule from a register edit", () => {
	let db: ReturnType<typeof createTestDb>;
	let rules: TransactionRuleService;
	let ledger: TransactionService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: "checking",
				budgetId: "budget",
				name: "Checking",
				type: "checking",
			})
			.run();
		rules = new TransactionRuleService(db);
		ledger = new TransactionService(db);
	});

	function importCsv(...rows: string[]) {
		new ImportService(db).commit("budget", {
			accountId: "checking",
			fileType: "csv",
			contents: ["Date,Payee,Amount", ...rows].join("\n"),
		});
		return ledger.list("budget").transactions;
	}

	it("saves the rule at #1 and gives the next matching import the new Payee", () => {
		rules.create(
			"budget",
			{
				name: "Existing rule",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "NETFLIX",
					},
				],
				actions: {},
			},
			"owner",
		);
		const [imported] = importCsv("2026-04-23,SQ *BLUE BOTTLE 0423,-5.75");
		const renamed = ledger.update(
			"budget",
			imported.id,
			{ payeeId: null, payeeName: "Blue Bottle Coffee" },
			"owner",
		);
		const source = quickRuleSource(imported, renamed);
		if (!source) throw new Error("expected a Quick Rule offer");

		const draft = quickRuleDraft(source, {
			statementText: suggestStatementToken(source.originalStatement),
			apply: { payee: true, category: false, tags: false, memo: false },
		});
		rules.create("budget", { ...draft, position: 0 }, "owner");

		expect(rules.list("budget").map((rule) => rule.name)).toEqual([
			"Quick Rule: SQ *BLUE BOTTLE",
			"Existing rule",
		]);
		const next = importCsv(
			"2026-04-23,SQ *BLUE BOTTLE 0423,-5.75",
			"2026-05-17,SQ *BLUE BOTTLE 0517,-6.25",
		).find((row) => row.originalStatement === "SQ *BLUE BOTTLE 0517");
		expect(next?.payeeName).toBe("Blue Bottle Coffee");
	});
});
