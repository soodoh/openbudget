import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type {
	CreateTransactionRuleInput,
	XRaySandboxTransaction,
} from "@/lib/contracts/transaction-rules";
import { CategoryService } from "@/lib/services/category-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** Transaction X-Ray: how the cascade treats one transaction, read-only. */
describe("Transaction X-Ray", () => {
	let db: ReturnType<typeof createTestDb>;
	let rules: TransactionRuleService;
	let ledger: TransactionService;
	let shoppingId: string;
	let groceriesId: string;
	let onlineTagId: string;
	let householdTagId: string;
	let amazonId: string;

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
		shoppingId = categories.createCategory("budget", group.id, {
			name: "Shopping",
		}).id;
		groceriesId = categories.createCategory("budget", group.id, {
			name: "Groceries",
		}).id;
		const tags = new TagService(db);
		onlineTagId = tags.create("budget", { name: "Online" }, "owner").id;
		householdTagId = tags.create("budget", { name: "Household" }, "owner").id;
		amazonId = new PayeeService(db).create(
			"budget",
			{ name: "Amazon", autoCategoryId: shoppingId },
			"owner",
		).id;
		rules = new TransactionRuleService(db);
		ledger = new TransactionService(db);
	});

	function addRule(input: CreateTransactionRuleInput) {
		return rules.create("budget", input, "owner");
	}

	/** The engine ticket's three-rule Amazon setup. */
	function addAmazonRules() {
		return [
			addRule({
				name: "Amazon Marketplace",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "amzn mktp",
					},
				],
				actions: { setPayeeId: amazonId, addTagIds: [onlineTagId] },
			}),
			addRule({
				name: "Amazon household",
				stopProcessing: true,
				conditions: [{ field: "payee", operator: "is", payeeIds: [amazonId] }],
				actions: { addTagIds: [householdTagId] },
			}),
			addRule({
				name: "Amazon groceries",
				conditions: [{ field: "payee", operator: "is", payeeIds: [amazonId] }],
				actions: {
					classification: { type: "setCategory", categoryId: groceriesId },
				},
			}),
		];
	}

	function sandbox(
		overrides: Partial<XRaySandboxTransaction> = {},
	): XRaySandboxTransaction {
		return {
			originalStatement: "AMZN MKTP US*123",
			payeeName: "AMZN MKTP US*123",
			amount: -2500,
			accountId: "checking",
			categoryId: null,
			memo: null,
			tagIds: [],
			reconciled: false,
			alreadySplit: false,
			entryKind: "normal",
			...overrides,
		};
	}

	it("traces the Amazon worked example on a sandbox transaction", () => {
		const [marketplace, household, groceries] = addAmazonRules();

		const xray = rules.xray("budget", {
			source: "sandbox",
			transaction: sandbox(),
		});

		expect(xray.steps).toEqual([
			expect.objectContaining({
				ruleId: marketplace.id,
				ruleName: "Amazon Marketplace",
				order: 1,
				status: "matched",
			}),
			expect.objectContaining({
				ruleId: household.id,
				order: 2,
				status: "stopped_chain",
			}),
			expect.objectContaining({
				ruleId: groceries.id,
				order: 3,
				status: "halted",
				haltedByRuleName: "Amazon household",
				haltedByOrder: 2,
			}),
		]);
		expect(xray.fallback).toEqual({
			status: "applied",
			payeeName: "Amazon",
			categoryId: shoppingId,
		});
		expect(xray.before).toEqual(
			expect.objectContaining({
				payeeName: "AMZN MKTP US*123",
				categoryId: null,
				tagIds: [],
			}),
		);
		expect(xray.after).toEqual(
			expect.objectContaining({
				payeeName: "Amazon",
				categoryId: shoppingId,
				tagIds: [onlineTagId, householdTagId],
			}),
		);
		expect(xray).toEqual(
			expect.objectContaining({
				transactionId: null,
				originalStatement: "AMZN MKTP US*123",
			}),
		);
	});

	it("protects a sandbox opening entry from every rule and the fallback", () => {
		addAmazonRules();

		const xray = rules.xray("budget", {
			source: "sandbox",
			transaction: sandbox({ entryKind: "opening" }),
		});

		expect(xray.steps.map((step) => step.status)).toEqual([
			"protected_system",
			"protected_system",
			"protected_system",
		]);
		expect(xray.fallback).toEqual({
			status: "skipped",
			reason: "protected_system",
		});
		expect(xray.after).toEqual(xray.before);
	});

	it("gives a sandbox transaction its account's Member Attribution", () => {
		db.insert(schema.financialAccount)
			.values({
				id: "attributed",
				budgetId: "budget",
				name: "Owner's Checking",
				type: "checking",
				attributedUserId: "owner",
			})
			.run();
		for (const operator of ["is", "is_not"] as const) {
			addRule({
				name: `Attribution ${operator} owner`,
				conditions: [
					{ field: "memberAttribution", operator, userIds: ["owner"] },
				],
				actions: { addTagIds: [onlineTagId] },
			});
		}
		const statuses = (accountId: string) =>
			rules
				.xray("budget", {
					source: "sandbox",
					transaction: sandbox({ accountId }),
				})
				.steps.map((step) => step.status);

		expect(statuses("attributed")).toEqual(["matched", "condition_not_met"]);
		expect(statuses("checking")).toEqual(["condition_not_met", "matched"]);
	});

	it("shows a disabled rule as Disabled and runs the rest", () => {
		const [marketplace] = addAmazonRules();
		rules.update("budget", marketplace.id, { enabled: false }, "owner");

		const xray = rules.xray("budget", {
			source: "sandbox",
			transaction: sandbox(),
		});

		expect(xray.steps.map((step) => step.status)).toEqual([
			"disabled",
			"condition_not_met",
			"condition_not_met",
		]);
		expect(xray.fallback).toEqual({ status: "skipped", reason: "no_payee" });
	});

	it("guards a sandbox already-split row from a Set Category rule", () => {
		addRule({
			name: "Amazon groceries",
			conditions: [{ field: "payee", operator: "is", payeeIds: [amazonId] }],
			actions: {
				classification: { type: "setCategory", categoryId: groceriesId },
			},
		});

		const xray = rules.xray("budget", {
			source: "sandbox",
			transaction: sandbox({ payeeName: "amazon", alreadySplit: true }),
		});

		expect(xray.steps).toEqual([
			expect.objectContaining({
				status: "already_split_guarded",
				guards: ["already_split"],
			}),
		]);
		expect(xray.alreadySplit).toBe(true);
		expect(xray.fallback).toEqual({
			status: "skipped",
			reason: "already_classified",
		});
	});

	it("explains a real ledger transaction without changing it", () => {
		addAmazonRules();
		const row = ledger.create(
			"budget",
			{
				accountId: "checking",
				date: "2026-03-10",
				amount: -2500,
				payeeName: "AMZN MKTP US*991",
				originalStatement: "AMZN MKTP US*991",
			},
			"owner",
		);

		const xray = rules.xray("budget", {
			source: "transaction",
			transactionId: row.id,
		});

		expect(xray).toEqual(
			expect.objectContaining({
				transactionId: row.id,
				date: "2026-03-10",
				originalStatement: "AMZN MKTP US*991",
				reconciled: false,
			}),
		);
		expect(xray.steps.map((step) => step.status)).toEqual([
			"matched",
			"stopped_chain",
			"halted",
		]);
		expect(ledger.list("budget").transactions).toEqual([
			expect.objectContaining({
				payeeName: "AMZN MKTP US*991",
				categoryId: null,
			}),
		]);
	});

	it("rejects a transaction from another Budget", () => {
		expect(() =>
			rules.xray("budget", {
				source: "transaction",
				transactionId: "missing",
			}),
		).toThrow(expect.objectContaining({ status: 404 }));
	});

	it("rejects a sandbox naming another Budget's Account", () => {
		expect(() =>
			rules.xray("budget", {
				source: "sandbox",
				transaction: sandbox({ accountId: "elsewhere" }),
			}),
		).toThrow(expect.objectContaining({ status: 404 }));
	});
});
