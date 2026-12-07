import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { CategoryService } from "@/lib/services/category-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** Settings > Rules Matches: what the full cascade matches among existing rows. */
describe("Transaction Rule Matches counts", () => {
	let db: ReturnType<typeof createTestDb>;
	let rules: TransactionRuleService;
	let ledger: TransactionService;
	let coffeeId: string;
	let blueBottleId: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: "member",
				budgetId: "budget",
				userId: "owner",
				role: "owner",
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: "checking",
				budgetId: "budget",
				name: "Checking",
				type: "checking",
			})
			.run();
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Everyday" });
		coffeeId = categories.createCategory("budget", group.id, {
			name: "Coffee",
		}).id;
		blueBottleId = new PayeeService(db).create(
			"budget",
			{ name: "Blue Bottle" },
			"owner",
		).id;
		rules = new TransactionRuleService(db);
		ledger = new TransactionService(db);
	});

	function addRule(input: CreateTransactionRuleInput) {
		return rules.create("budget", input, "owner");
	}

	function addRow(originalStatement: string, amount = -550) {
		return ledger.create(
			"budget",
			{
				accountId: "checking",
				date: "2026-03-10",
				amount,
				payeeName: originalStatement,
				originalStatement,
			},
			"owner",
		);
	}

	function addBlueBottleRules() {
		const rename = addRule({
			name: "Rename Blue Bottle",
			conditions: [
				{
					field: "originalStatement",
					operator: "contains",
					value: "SQ *BLUE BOTTLE",
				},
			],
			actions: { setPayeeId: blueBottleId },
		});
		const coffee = addRule({
			name: "Blue Bottle is coffee",
			conditions: [
				{ field: "payee", operator: "is", payeeIds: [blueBottleId] },
			],
			actions: {
				classification: { type: "setCategory", categoryId: coffeeId },
			},
		});
		return { rename, coffee };
	}

	it("counts rows a later rule matches only because an earlier rule renamed them", () => {
		addRow("SQ *BLUE BOTTLE 0423");
		addRow("SQ *BLUE BOTTLE 0611");
		addRow("STARBUCKS #1234");
		const { rename, coffee } = addBlueBottleRules();

		expect(rules.matchCounts("budget")).toEqual({
			[rename.id]: 2,
			[coffee.id]: 2,
		});
	});

	it("counts nothing for a disabled rule or for rules after a matched stop gate", () => {
		addRow("SQ *BLUE BOTTLE 0423");
		const { rename, coffee } = addBlueBottleRules();
		rules.update("budget", rename.id, { stopProcessing: true }, "owner");
		const disabled = addRule({
			name: "Any outflow",
			enabled: false,
			conditions: [
				{ field: "amount", direction: "outflow", operator: ">", amount: 0 },
			],
			actions: { setHidden: true },
		});

		expect(rules.matchCounts("budget")).toEqual({
			[rename.id]: 1,
			[coffee.id]: 0,
			[disabled.id]: 0,
		});
	});

	it("reads each row's Tags, transfer, and split state", () => {
		db.insert(schema.financialAccount)
			.values({
				id: "savings",
				budgetId: "budget",
				name: "Savings",
				type: "savings",
			})
			.run();
		const tagId = new TagService(db).create(
			"budget",
			{ name: "Trip" },
			"owner",
		).id;
		ledger.create(
			"budget",
			{
				accountId: "checking",
				date: "2026-03-10",
				amount: -900,
				tagIds: [tagId],
			},
			"owner",
		);
		ledger.create(
			"budget",
			{
				accountId: "checking",
				date: "2026-03-11",
				amount: -5000,
				transferAccountId: "savings",
			},
			"owner",
		);
		ledger.create(
			"budget",
			{
				accountId: "checking",
				date: "2026-03-12",
				amount: -1000,
				splits: [
					{ amount: -400, categoryId: coffeeId },
					{ amount: -600, categoryId: coffeeId },
				],
			},
			"owner",
		);
		addRow("UNCATEGORIZED SHOP");
		const tagged = addRule({
			name: "Trip spending",
			conditions: [{ field: "tags", operator: "has_any", tagIds: [tagId] }],
			actions: { setMemo: { mode: "append", text: "trip" } },
		});
		const uncategorized = addRule({
			name: "Uncategorized",
			conditions: [{ field: "category", operator: "is_uncategorized" }],
			actions: { setMemo: { mode: "append", text: "check" } },
		});

		// Uncategorized: the tagged row and the shop, not the transfer legs or the split.
		expect(rules.matchCounts("budget")).toEqual({
			[tagged.id]: 1,
			[uncategorized.id]: 2,
		});
	});
});
