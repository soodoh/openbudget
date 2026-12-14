import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
	transactionSplit,
	user,
} from "@/db/schema";
import type { PayeeAutoCategoryMode } from "@/lib/contracts/common";
import {
	type PayeeMergedContext,
	PayeeMergeService,
} from "@/lib/services/payee-merge";
import { PayeeService } from "@/lib/services/payee-service";
import { transactionRulePayeeMergeHooks } from "@/lib/services/transaction-rule-payee-merge";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("PayeeMergeService.merge", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: PayeeService;
	let merger: PayeeMergeService;

	beforeEach(() => {
		db = createTestDb();
		service = new PayeeService(db);
		merger = new PayeeMergeService(db);
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		for (const id of ["budget", "other"]) {
			db.insert(budget).values({ id, name: id, createdBy: "owner" }).run();
			db.insert(categoryGroup)
				.values({ id: `group-${id}`, budgetId: id, name: "Group" })
				.run();
			for (const name of ["Coffee", "Dining"])
				db.insert(category)
					.values({
						id: `${name.toLowerCase()}-${id}`,
						groupId: `group-${id}`,
						name,
					})
					.run();
			db.insert(financialAccount)
				.values({
					id: `acct-${id}`,
					budgetId: id,
					name: id,
					type: "checking",
				})
				.run();
		}
	});

	function addPayee(
		id: string,
		name: string,
		options: {
			budgetId?: string;
			autoCategoryId?: string;
			autoCategoryMode?: PayeeAutoCategoryMode;
			isHidden?: boolean;
		} = {},
	) {
		db.insert(payee)
			.values({
				id,
				budgetId: options.budgetId ?? "budget",
				name,
				autoCategoryId: options.autoCategoryId ?? null,
				autoCategoryMode: options.autoCategoryMode ?? "auto_learn",
				isHidden: options.isHidden ?? false,
			})
			.run();
		return service.getById(options.budgetId ?? "budget", id);
	}
	const addTransaction = (
		id: string,
		payeeId: string | null,
		options: { date?: string; categoryId?: string } = {},
	) =>
		db
			.insert(transaction)
			.values({
				id,
				accountId: "acct-budget",
				date: options.date ?? "2026-01-01",
				amount: -500,
				payeeId,
				categoryId: options.categoryId ?? null,
				reviewStatus: "reviewed",
			})
			.run();
	const addSplit = (id: string, transactionId: string, payeeId: string) =>
		db
			.insert(transactionSplit)
			.values({ id, transactionId, payeeId, amount: -250 })
			.run();
	const addSchedule = (id: string, payeeId: string | null) =>
		db
			.insert(scheduledTransaction)
			.values({
				id,
				accountId: "acct-budget",
				frequency: "monthly",
				nextDate: "2026-02-01",
				amount: -500,
				payeeId,
			})
			.run();
	const addScheduleSplit = (
		id: string,
		scheduledTransactionId: string,
		payeeId: string,
	) =>
		db
			.insert(scheduledTransactionSplit)
			.values({ id, scheduledTransactionId, payeeId, amount: -250 })
			.run();

	/** Every payee id held by any of the four reference kinds. */
	function referencedPayeeIds() {
		return [
			...db.select({ id: transaction.payeeId }).from(transaction).all(),
			...db
				.select({ id: transactionSplit.payeeId })
				.from(transactionSplit)
				.all(),
			...db
				.select({ id: scheduledTransaction.payeeId })
				.from(scheduledTransaction)
				.all(),
			...db
				.select({ id: scheduledTransactionSplit.payeeId })
				.from(scheduledTransactionSplit)
				.all(),
		].map(({ id }) => id);
	}

	it("merges STARBUCKS #1234 into Starbucks Coffee, keeping the survivor's settings", () => {
		const survivor = addPayee("p-starbucks", "Starbucks Coffee", {
			autoCategoryId: "coffee-budget",
			autoCategoryMode: "always",
			isHidden: true,
		});
		expect(survivor.isHidden).toBe(true);
		addPayee("p-raw", "STARBUCKS #1234");
		for (const id of ["tx-1", "tx-2", "tx-3"])
			addTransaction(id, "p-raw", { categoryId: "dining-budget" });
		addTransaction("tx-split-parent", null);
		addSplit("split-1", "tx-split-parent", "p-raw");
		addSchedule("sched-1", "p-raw");

		const merged = merger.merge(
			"budget",
			{ survivorId: survivor.id, sourceIds: ["p-raw"] },
			"editor",
		);

		expect(merged).toEqual(survivor);
		expect(merged.isHidden).toBe(true);
		expect(service.list("budget")).toEqual([survivor]);
		expect(service.referenceCounts("budget").get(survivor.id)).toEqual({
			transactions: 3,
			splits: 1,
			scheduledTransactions: 1,
			scheduledSplits: 0,
			transactionRules: 0,
			total: 5,
		});
		expect(new Set(referencedPayeeIds())).toEqual(new Set([survivor.id, null]));
	});

	/** Every Payee, its reference counts, and every reference row. */
	function ledgerState(budgetId = "budget") {
		return {
			payees: service.list(budgetId),
			counts: [...service.referenceCounts(budgetId)],
			references: referencedPayeeIds(),
		};
	}

	function seedThreePayees() {
		const survivor = addPayee("p-survivor", "Corner Store");
		addPayee("p-a", "CORNER STORE 01");
		addPayee("p-b", "Corner Str");
		addTransaction("tx-a", "p-a");
		addTransaction("tx-b", "p-b");
		addTransaction("tx-survivor", survivor.id);
		addTransaction("tx-parent", null);
		addSplit("split-b", "tx-parent", "p-b");
		addSchedule("sched-a", "p-a");
		addSchedule("sched-parent", null);
		addScheduleSplit("sched-split-a", "sched-parent", "p-a");
		addScheduleSplit("sched-split-b", "sched-parent", "p-b");
		return survivor;
	}

	it("folds several sources into the survivor across all four reference kinds", () => {
		const survivor = seedThreePayees();

		merger.merge(
			"budget",
			{ survivorId: survivor.id, sourceIds: ["p-a", "p-b", "p-a"] },
			"owner",
		);

		expect(service.list("budget").map(({ id }) => id)).toEqual([survivor.id]);
		expect(service.referenceCounts("budget").get(survivor.id)).toEqual({
			transactions: 3,
			splits: 1,
			scheduledTransactions: 1,
			scheduledSplits: 2,
			transactionRules: 0,
			total: 7,
		});
		expect(new Set(referencedPayeeIds())).toEqual(new Set([survivor.id, null]));
	});

	it("repoints SQL foreign-key tables and JSON Transaction Rule references via merge hooks, updating rule reference counts", () => {
		const survivor = addPayee("p-survivor", "Amazon");
		const source = addPayee("p-source", "AMZN");
		addTransaction("tx-source", source.id);
		const rules = new TransactionRuleService(db);
		const rule = rules.create(
			"budget",
			{
				name: "Amazon split",
				conditions: [
					{
						field: "payee",
						operator: "is",
						payeeIds: [source.id, survivor.id],
					},
				],
				actions: {
					setPayeeId: source.id,
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "coffee-budget",
								payeeId: source.id,
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: "dining-budget",
								payeeId: null,
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			},
			"owner",
		);

		expect(service.referenceCounts("budget").get(source.id)).toEqual({
			transactions: 1,
			splits: 0,
			scheduledTransactions: 0,
			scheduledSplits: 0,
			transactionRules: 1,
			total: 2,
		});

		// Without hooks, SQL FK columns repoint cleanly without attempting a SQL UPDATE on transaction_rule.
		// With transactionRulePayeeMergeHooks, JSON rule references repoint to the survivor in the same transaction.
		merger.merge(
			"budget",
			{ survivorId: survivor.id, sourceIds: [source.id] },
			"owner",
			transactionRulePayeeMergeHooks,
		);

		expect(service.referenceCounts("budget").get(survivor.id)).toEqual({
			transactions: 1,
			splits: 0,
			scheduledTransactions: 0,
			scheduledSplits: 0,
			transactionRules: 1,
			total: 2,
		});
		expect(rules.list("budget")).toEqual([
			expect.objectContaining({
				id: rule.id,
				conditions: [
					{
						field: "payee",
						enabled: true,
						operator: "is",
						payeeIds: [survivor.id],
					},
				],
				actions: expect.objectContaining({
					setPayeeId: survivor.id,
					classification: expect.objectContaining({
						lines: [
							expect.objectContaining({ payeeId: survivor.id }),
							expect.objectContaining({ payeeId: null }),
						],
					}),
				}),
			}),
		]);
	});

	it("rolls the whole merge back when a follow-up hook fails", () => {
		const survivor = seedThreePayees();
		const before = ledgerState();
		const onMerged = vi.fn(() => {
			throw new Error("rule creation failed");
		});

		expect(() =>
			merger.merge(
				"budget",
				{ survivorId: survivor.id, sourceIds: ["p-a", "p-b"] },
				"editor",
				{ onMerged },
			),
		).toThrow("rule creation failed");
		expect(onMerged).toHaveBeenCalledOnce();
		expect(ledgerState()).toEqual(before);
	});

	it("hands the follow-up hook the merge transaction and the deleted source names", () => {
		const survivor = seedThreePayees();
		const onMerged = vi.fn((context: PayeeMergedContext) => {
			// Writes through the hook's transaction see the merge in progress.
			expect(
				new PayeeService(context.tx).referenceCounts("budget").get(survivor.id)
					?.total,
			).toBe(7);
		});

		merger.merge(
			"budget",
			{ survivorId: survivor.id, sourceIds: ["p-b", "p-a"] },
			"editor",
			{ onMerged },
		);

		expect(onMerged).toHaveBeenCalledWith(
			expect.objectContaining({
				budgetId: "budget",
				survivorId: survivor.id,
				sourceIds: ["p-b", "p-a"],
				sourceNames: ["Corner Str", "CORNER STORE 01"],
			}),
		);
	});

	it.each(["Starting Balance", "reconciliation balance adjustment"])(
		"refuses the %s system payee as a merge source and changes nothing",
		(systemName) => {
			const survivor = seedThreePayees();
			addPayee("p-system", systemName);
			addTransaction("tx-system", "p-system");
			const before = ledgerState();

			expect(() =>
				merger.merge(
					"budget",
					{ survivorId: survivor.id, sourceIds: ["p-a", "p-system"] },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(ledgerState()).toEqual(before);
		},
	);

	it("lets a system payee survive a merge", () => {
		const opening = addPayee("p-opening", "Starting Balance");
		addPayee("p-a", "Opening Balance");
		addTransaction("tx-a", "p-a");

		expect(
			merger.merge(
				"budget",
				{ survivorId: opening.id, sourceIds: ["p-a"] },
				"editor",
			),
		).toEqual(opening);
		expect(service.referenceCounts("budget").get(opening.id)?.total).toBe(1);
	});

	it("forbids viewers from merging", () => {
		const survivor = seedThreePayees();
		const before = ledgerState();

		expect(() =>
			merger.merge(
				"budget",
				{ survivorId: survivor.id, sourceIds: ["p-a"] },
				"viewer",
			),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(ledgerState()).toEqual(before);
	});

	it("refuses payees from another budget, unknown payees, empty sources and self-merges", () => {
		const survivor = seedThreePayees();
		addPayee("p-foreign", "Foreign", { budgetId: "other" });
		const before = ledgerState();
		const attempt = (survivorId: string, sourceIds: string[]) => () =>
			merger.merge("budget", { survivorId, sourceIds }, "editor");

		expect(attempt(survivor.id, ["p-a", "p-foreign"])).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(attempt("p-foreign", ["p-a"])).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(attempt(survivor.id, ["missing"])).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(attempt(survivor.id, [])).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(attempt(survivor.id, ["p-a", survivor.id])).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		expect(ledgerState()).toEqual(before);
		expect(service.list("other").map(({ id }) => id)).toEqual(["p-foreign"]);
	});

	it("keeps the survivor's own auto category until its next qualifying save", () => {
		const survivor = addPayee("p-survivor", "Starbucks Coffee");
		addPayee("p-raw", "STARBUCKS #1234");
		addTransaction("tx-1", "p-raw", {
			date: "2026-01-01",
			categoryId: "coffee-budget",
		});
		addTransaction("tx-2", "p-raw", {
			date: "2026-01-02",
			categoryId: "coffee-budget",
		});

		expect(
			merger.merge(
				"budget",
				{ survivorId: survivor.id, sourceIds: ["p-raw"] },
				"editor",
			),
		).toEqual(survivor);
		new TransactionService(db).create("budget", {
			accountId: "acct-budget",
			date: "2026-01-03",
			amount: -500,
			payeeId: survivor.id,
			categoryId: "coffee-budget",
		});
		expect(service.getById("budget", survivor.id).autoCategoryId).toBe(
			"coffee-budget",
		);
	});
});
