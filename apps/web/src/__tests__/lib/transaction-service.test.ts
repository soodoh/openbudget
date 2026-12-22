import { Database } from "bun:sqlite";
import { eq, inArray, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	budget,
	budgetMember,
	category,
	categoryGroup,
	payee,
	transaction,
	transactionAttachment,
	user,
} from "@/db/schema";
import type {
	CreateTransactionInput,
	TransactionListFilter,
} from "@/lib/contracts/ledger";
import { AccountService } from "@/lib/services/account-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const cutoff = "2026-02-01";
const later = "2026-02-02";
const status = (code: number) => expect.objectContaining({ status: code });

describe("TransactionService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: TransactionService;
	let accounts: AccountService;
	let payees: PayeeService;
	let checking: string;
	let savings: string;
	let tracking: string;
	let foreign: string;

	function create(input: Partial<CreateTransactionInput> = {}) {
		return service.create("budget", {
			accountId: checking,
			date: cutoff,
			amount: -300,
			...input,
		});
	}

	beforeEach(() => {
		db = createTestDb();
		service = new TransactionService(db);
		accounts = new AccountService(db);
		payees = new PayeeService(db);
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		for (const id of ["budget", "other"]) {
			db.insert(budget).values({ id, name: id, createdBy: "owner" }).run();
			db.insert(categoryGroup)
				.values({ id: `group-${id}`, budgetId: id, name: "Group" })
				.run();
			db.insert(category)
				.values({ id: `cat-${id}`, groupId: `group-${id}`, name: "Groceries" })
				.run();
		}
		db.insert(category)
			.values({ id: "fuel", groupId: "group-budget", name: "Fuel" })
			.run();
		checking = accounts.create("budget", {
			name: "Checking",
			type: "checking",
		}).id;
		savings = accounts.create("budget", {
			name: "Savings",
			type: "savings",
		}).id;
		tracking = accounts.create("budget", {
			name: "Tracking",
			type: "other_asset",
		}).id;
		foreign = accounts.create("other", { name: "Foreign", type: "cash" }).id;
	});

	it("rejects all foreign references on create and update", () => {
		const foreignPayee = payees.findOrCreateByName("other", "Other");
		const badInputs = [
			{ accountId: foreign },
			{ transferAccountId: foreign },
			{ categoryId: "cat-other" },
			{ payeeId: foreignPayee.id },
			{ splits: [{ categoryId: "cat-other", amount: -300 }] },
			{ transferAccountId: savings, categoryId: "cat-other" },
		];
		const own = create();
		for (const input of badInputs) {
			expect(() => create(input)).toThrow(status(404));
			expect(() => service.update("budget", own.id, input)).toThrow(
				status(404),
			);
		}
		const other = service.create("other", {
			accountId: foreign,
			date: cutoff,
			amount: 10,
		});
		for (const lookup of [
			() => service.getById("budget", other.id),
			() => service.update("budget", other.id, { amount: 20 }),
			() => service.delete("budget", other.id),
			() => service.reconcilePreview("budget", foreign, cutoff, 0),
			() =>
				service.reconcile("budget", {
					accountId: foreign,
					date: cutoff,
					statementBalance: 0,
				}),
		]) {
			expect(lookup).toThrow(status(404));
		}
		expect(service.list("budget").transactions).toEqual([own]);
	});

	it("rejects posting or moving transactions to closed accounts or using them as new transfer legs", () => {
		const own = create();
		accounts.update("budget", savings, { closed: true });
		expect(() => create({ accountId: savings })).toThrow(status(409));
		expect(() => create({ transferAccountId: savings })).toThrow(status(409));
		expect(() =>
			service.update("budget", own.id, { accountId: savings }),
		).toThrow(status(409));
		expect(() =>
			service.update("budget", own.id, { transferAccountId: savings }),
		).toThrow(status(409));
		accounts.update("budget", checking, { closed: true });
		expect(() => service.update("budget", own.id, { amount: -100 })).toThrow(
			status(409),
		);
		expect(() =>
			service.reconcile("budget", {
				accountId: checking,
				date: cutoff,
				statementBalance: 1,
				createAdjustment: true,
			}),
		).toThrow(status(409));
	});

	it("blocks updates, deletion and every bulk action if either existing transfer account is closed", () => {
		const transfer = create({ transferAccountId: savings });
		const counterpartId = transfer.transferTransactionId as string;
		const open = create({ accountId: tracking });
		const before = service.list("budget").transactions;
		for (const accountId of [checking, savings]) {
			accounts.update("budget", accountId, { closed: true });
			for (const patch of [
				{ accountId: tracking },
				{ transferAccountId: tracking },
				{ transferAccountId: null },
				{ memo: "Changed", payeeName: "New payee" },
			]) {
				expect(() => service.update("budget", transfer.id, patch)).toThrow(
					status(409),
				);
			}
			for (const id of [transfer.id, counterpartId])
				expect(() => service.delete("budget", id)).toThrow(status(409));
			const tagService = new TagService(db);
			const testTag = tagService.create("budget", {
				name: `ClosedTest-${accountId}`,
				color: "red",
			});
			const actions: Array<
				| { action: "delete" }
				| { action: "set_cleared"; cleared: boolean }
				| {
						action: "set_review_status";
						reviewStatus: "needs_review" | "reviewed";
				  }
				| { action: "set_review_note"; reviewNote: string | null }
				| { action: "set_category"; categoryId: string | null }
				| { action: "add_tags"; tagIds: string[] }
				| { action: "remove_tags"; tagIds: string[] }
			> = [
				{ action: "delete" },
				{ action: "set_cleared", cleared: true },
				{ action: "set_review_status", reviewStatus: "needs_review" },
				{ action: "set_review_note", reviewNote: "Check" },
				{ action: "set_category", categoryId: "fuel" },
				{ action: "add_tags", tagIds: [testTag.id] },
				{ action: "remove_tags", tagIds: [testTag.id] },
			];
			for (const action of actions) {
				expect(() =>
					service.bulkAction("budget", {
						...action,
						transactionIds: [open.id, transfer.id],
					}),
				).toThrow(status(409));
			}
			expect(service.list("budget").transactions).toEqual(before);
			expect(payees.list("budget")).toEqual([]);
			accounts.update("budget", accountId, { closed: false });
		}
	});

	it("validates sum, parent and transfer rules and replaces or removes splits atomically", () => {
		const splits = [
			{ categoryId: "cat-budget", amount: -100 },
			{ categoryId: null, amount: -200, memo: "cash" },
		];
		for (const input of [
			{ splits: splits.slice(0, 1) },
			{ categoryId: "cat-budget", splits },
			{ transferAccountId: savings, splits },
		]) {
			expect(() => create(input)).toThrow(status(400));
		}
		const saved = create({ splits });
		expect(saved).toMatchObject({ categoryId: null, amount: -300 });
		expect(saved.splits).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					categoryId: "cat-budget",
					categoryName: "Groceries",
					amount: -100,
					transactionId: saved.id,
				}),
				expect.objectContaining({
					categoryId: null,
					categoryName: null,
					amount: -200,
					memo: "cash",
				}),
			]),
		);
		expect(() => service.update("budget", saved.id, { amount: -100 })).toThrow(
			status(400),
		);
		expect(service.getById("budget", saved.id)).toEqual(saved);
		const updated = service.update("budget", saved.id, {
			amount: -100,
			splits: [{ categoryId: "fuel", amount: -100 }],
		});
		expect(updated.splits).toMatchObject([
			{ categoryId: "fuel", amount: -100 },
		]);
		expect(
			service.update("budget", saved.id, { splits: [], categoryId: "fuel" }),
		).toMatchObject({ splits: [], categoryId: "fuel" });
	});

	it("creates, edits from either leg and deletes reciprocal transfers together", () => {
		expect(() => create({ transferAccountId: checking })).toThrow(status(400));
		const source = create({
			transferAccountId: savings,
			categoryId: "cat-budget",
			cleared: true,
		});
		const otherId = source.transferTransactionId as string;
		expect(source.categoryId).toBeNull();
		expect(service.getById("budget", otherId)).toMatchObject({
			accountId: savings,
			amount: 300,
			date: cutoff,
			transferTransactionId: source.id,
			categoryId: null,
			cleared: false,
		});
		service.update("budget", otherId, {
			date: later,
			amount: 500,
			transferAccountId: tracking,
			categoryId: "cat-budget",
		});
		expect(service.getById("budget", source.id)).toMatchObject({
			accountId: tracking,
			amount: -500,
			date: later,
			transferTransactionId: otherId,
			categoryId: null,
			cleared: true,
		});
		expect(service.getById("budget", otherId)).toMatchObject({
			categoryId: "cat-budget",
		});
		service.update("budget", source.id, { categoryId: "fuel" });
		expect(service.getById("budget", source.id).categoryId).toBeNull();
		expect(service.getById("budget", otherId).categoryId).toBe("fuel");
		service.delete("budget", otherId);
		expect(service.list("budget").transactions).toEqual([]);
	});

	it("rejects on-budget account changes that would invalidate existing categorized transfers", () => {
		const source = create({ transferAccountId: tracking, categoryId: "fuel" });
		const before = service.list("budget").transactions;
		expect(() =>
			accounts.update("budget", checking, { onBudget: false }),
		).toThrow(status(409));
		expect(() =>
			accounts.update("budget", tracking, { onBudget: true }),
		).toThrow(status(422));
		expect(() =>
			accounts.update("budget", tracking, { type: "checking", onBudget: true }),
		).toThrow(status(409));
		expect(service.list("budget").transactions).toEqual(before);
		expect(service.getById("budget", source.id).categoryId).toBe("fuel");
	});

	it("preserves the surviving transfer leg's category when unlinking unless explicitly cleared or replaced by splits", () => {
		const transfer = () =>
			create({ transferAccountId: tracking, categoryId: "cat-budget" });
		const categorized = transfer();
		expect(
			service.update("budget", categorized.id, { transferAccountId: null }),
		).toMatchObject({
			transferTransactionId: null,
			categoryId: "cat-budget",
		});
		expect(() =>
			service.getById("budget", categorized.transferTransactionId as string),
		).toThrow(status(404));
		const uncategorized = transfer();
		expect(
			service.update("budget", uncategorized.transferTransactionId as string, {
				transferAccountId: null,
			}).categoryId,
		).toBeNull();
		expect(
			service.update("budget", transfer().id, {
				transferAccountId: null,
				categoryId: null,
			}).categoryId,
		).toBeNull();
		expect(
			service.update("budget", transfer().id, {
				transferAccountId: null,
				splits: [],
			}).categoryId,
		).toBe("cat-budget");
		expect(
			service.update("budget", transfer().id, {
				transferAccountId: null,
				splits: [{ categoryId: "fuel", amount: -300 }],
			}),
		).toMatchObject({
			categoryId: null,
			splits: [{ categoryId: "fuel", amount: -300 }],
		});
	});

	it("switches between single and paired entries and rolls back when a reciprocal insert fails", () => {
		const regular = create({ accountId: tracking, categoryId: "cat-budget" });
		const pair = service.update("budget", regular.id, {
			transferAccountId: savings,
		});
		const otherId = pair.transferTransactionId as string;
		expect(service.getById("budget", otherId).categoryId).toBe("cat-budget");
		expect(
			service.update("budget", regular.id, { transferAccountId: null }),
		).toMatchObject({ transferTransactionId: null });
		expect(() => service.getById("budget", otherId)).toThrow(status(404));
		db.run(
			sql`create trigger reject_credit before insert on "transaction" when new.amount > 0 begin select raise(abort, 'rejected credit'); end`,
		);
		expect(() =>
			create({ payeeName: "New Payee", transferAccountId: savings }),
		).toThrow();
		expect(service.list("budget").transactions.map(({ id }) => id)).toEqual([
			regular.id,
		]);
		expect(payees.list("budget")).toEqual([]);
	});

	describe("2-of-3 habit learning", () => {
		const groceries = "cat-budget";
		const household = "household";
		const learned = (payeeId: string) =>
			payees.getById("budget", payeeId).autoCategoryId;

		function costco() {
			db.insert(category)
				.values({ id: household, groupId: "group-budget", name: "Household" })
				.run();
			const { id } = payees.findOrCreateByName("budget", "Costco", groceries);
			create({ payeeId: id, date: "2026-01-05", categoryId: groceries });
			create({ payeeId: id, date: "2026-01-12", categoryId: household });
			create({
				payeeId: id,
				date: "2026-01-20",
				splits: [
					{ categoryId: household, amount: -200 },
					{ categoryId: "fuel", amount: -100 },
				],
			});
			const pending = create({
				payeeId: id,
				date: "2026-01-25",
				categoryId: household,
				reviewStatus: "needs_review",
			});
			return { payeeId: id, pending };
		}

		it("keeps Costco on Groceries until the Jan 25 Household is reviewed, then learns Household", () => {
			const { payeeId, pending } = costco();
			expect(learned(payeeId)).toBe(groceries);
			service.update("budget", pending.id, { reviewStatus: "reviewed" });
			expect(learned(payeeId)).toBe(household);
		});

		it("learns Household when Jan 25 is marked Reviewed in bulk", () => {
			const { payeeId, pending } = costco();
			service.bulkAction("budget", {
				transactionIds: [pending.id],
				action: "set_review_status",
				reviewStatus: "needs_review",
			});
			expect(learned(payeeId)).toBe(groceries);
			service.bulkAction("budget", {
				transactionIds: [pending.id],
				action: "set_review_status",
				reviewStatus: "reviewed",
			});
			expect(learned(payeeId)).toBe(household);
		});

		it("counts only categorized, Reviewed, non-split, non-transfer transactions", () => {
			const { id } = payees.findOrCreateByName("budget", "Store");
			create({ payeeId: id, date: "2026-01-01", categoryId: "fuel" });
			for (const date of ["2026-01-10", "2026-01-11"])
				create({
					payeeId: id,
					date,
					transferAccountId: tracking,
					categoryId: groceries,
				});
			for (const date of ["2026-01-12", "2026-01-13"])
				create({ payeeId: id, date });
			create({
				payeeId: id,
				date: "2026-01-14",
				categoryId: groceries,
				reviewStatus: "needs_review",
			});
			expect(learned(id)).toBeNull();
			create({ payeeId: id, date: "2026-01-03", categoryId: "fuel" });
			expect(learned(id)).toBe("fuel");
		});

		it("relearns when an edit changes the category", () => {
			const { id } = payees.findOrCreateByName("budget", "Store");
			const edited = create({
				payeeId: id,
				date: "2026-01-01",
				categoryId: groceries,
			});
			create({ payeeId: id, date: "2026-01-02", categoryId: "fuel" });
			expect(learned(id)).toBeNull();
			service.update("budget", edited.id, { categoryId: "fuel" });
			expect(learned(id)).toBe("fuel");
		});

		it("relearns both the old and the new Payee when an edit changes the Payee", () => {
			const store = payees.findOrCreateByName("budget", "Store").id;
			const market = payees.findOrCreateByName("budget", "Market").id;
			create({ payeeId: store, date: "2025-12-31", categoryId: "fuel" });
			create({ payeeId: store, date: "2026-01-01", categoryId: "fuel" });
			create({ payeeId: store, date: "2026-01-02", categoryId: groceries });
			const moved = create({
				payeeId: store,
				date: "2026-01-03",
				categoryId: groceries,
			});
			create({ payeeId: market, date: "2026-01-10", categoryId: groceries });
			expect([learned(store), learned(market)]).toEqual([groceries, null]);
			service.update("budget", moved.id, { payeeId: market });
			expect([learned(store), learned(market)]).toEqual(["fuel", groceries]);
		});

		it("does not learn from bulk recategorization", () => {
			const { id } = payees.findOrCreateByName("budget", "Store");
			const ids = [
				create({ payeeId: id, categoryId: "fuel" }).id,
				create({ payeeId: id, categoryId: groceries }).id,
			];
			service.bulkAction("budget", {
				transactionIds: ids,
				action: "set_category",
				categoryId: groceries,
			});
			expect(learned(id)).toBeNull();
		});

		it.each(["always", "off"] as const)(
			"never relearns a Payee in %s mode",
			(mode) => {
				const { payeeId, pending } = costco();
				db.update(payee)
					.set({ autoCategoryMode: mode })
					.where(eq(payee.id, payeeId))
					.run();
				service.update("budget", pending.id, { reviewStatus: "reviewed" });
				create({ payeeId, categoryId: household });
				expect(payees.getById("budget", payeeId)).toMatchObject({
					autoCategoryMode: mode,
					autoCategoryId: groceries,
				});
			},
		);

		it("keeps Always Groceries through reviewed Household saves, holds it while Off, and learns again after Auto-learn", () => {
			db.insert(category)
				.values({ id: household, groupId: "group-budget", name: "Household" })
				.run();
			const { id } = payees.findOrCreateByName("budget", "Costco");
			payees.update(
				"budget",
				id,
				{ autoCategoryMode: "always", autoCategoryId: groceries },
				"editor",
			);
			for (const date of ["2026-01-05", "2026-01-12", "2026-01-20"])
				create({ payeeId: id, date, categoryId: household });
			expect(learned(id)).toBe(groceries);

			payees.update("budget", id, { autoCategoryMode: "off" }, "editor");
			create({ payeeId: id, date: "2026-01-21", categoryId: household });
			expect(learned(id)).toBe(groceries);

			payees.update("budget", id, { autoCategoryMode: "auto_learn" }, "editor");
			expect(learned(id)).toBe(groceries);
			create({ payeeId: id, date: "2026-01-22", categoryId: household });
			expect(learned(id)).toBe(household);
		});
	});

	it("previews and reconciles only cleared entries through the statement date", () => {
		const eligible = create({ amount: 800, cleared: true });
		const uncleared = create({ amount: -50 });
		const future = create({ date: later, cleared: true });
		const input = { accountId: checking, date: cutoff, statementBalance: 800 };
		expect(service.reconcilePreview("budget", checking, cutoff, 800)).toEqual({
			accountId: checking,
			statementBalance: 800,
			clearedBalance: 800,
			difference: 0,
			unreconciledCount: 1,
		});
		expect(service.reconcile("budget", input)).toEqual({
			reconciledCount: 1,
			adjustmentTransactionId: null,
			clearedBalance: 800,
		});
		expect(service.reconcile("budget", input).reconciledCount).toBe(0);
		expect(service.getById("budget", eligible.id).reconciled).toBe(true);
		expect(service.getById("budget", uncleared.id).reconciled).toBe(false);
		expect(service.getById("budget", future.id).reconciled).toBe(false);
	});

	it("requires consent for an adjustment and records it as a reconciled entry", () => {
		const included = create({ cleared: true, amount: 800 });
		const input = { accountId: checking, date: cutoff, statementBalance: 750 };
		expect(
			service.reconcilePreview("budget", checking, cutoff, 750).difference,
		).toBe(-50);
		expect(() => service.reconcile("budget", input)).toThrow(status(400));
		expect(service.getById("budget", included.id).reconciled).toBe(false);
		const result = service.reconcile("budget", {
			...input,
			createAdjustment: true,
		});
		expect(result).toMatchObject({ reconciledCount: 1, clearedBalance: 750 });
		expect(
			service.getById("budget", result.adjustmentTransactionId as string),
		).toMatchObject({
			entryKind: "adjustment",
			cleared: true,
			reconciled: true,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			payeeName: "Reconciliation Balance Adjustment",
			amount: -50,
			date: cutoff,
		});
		expect(
			service.reconcilePreview("budget", checking, cutoff, 750),
		).toMatchObject({ difference: 0, unreconciledCount: 0 });
	});

	it("rolls back the adjustment and its payee if marking entries reconciled fails", () => {
		const existing = create({ cleared: true });
		db.run(sql`create trigger reject_reconciliation before update of reconciled on "transaction"
			begin select raise(abort, 'rejected reconciliation'); end`);
		expect(() =>
			service.reconcile("budget", {
				accountId: checking,
				date: cutoff,
				statementBalance: 0,
				createAdjustment: true,
			}),
		).toThrow();
		expect(service.list("budget").transactions).toEqual([existing]);
		expect(payees.list("budget")).toEqual([]);
	});

	it("protects reconciled ledger facts and reciprocal legs but permits metadata edits", () => {
		const source = create({
			transferAccountId: savings,
			amount: 100,
			cleared: true,
		});
		const otherId = source.transferTransactionId as string;
		service.reconcile("budget", {
			accountId: checking,
			date: cutoff,
			statementBalance: 100,
		});
		for (const edit of [
			{ amount: 101 },
			{ date: later },
			{ accountId: tracking },
			{ cleared: false },
			{ splits: [] },
			{ transferAccountId: null },
		]) {
			expect(() => service.update("budget", source.id, edit)).toThrow(
				status(409),
			);
		}
		for (const edit of [
			{ amount: -101 },
			{ date: later },
			{ accountId: tracking },
			{ transferAccountId: null },
		]) {
			expect(() => service.update("budget", otherId, edit)).toThrow(
				status(409),
			);
		}
		for (const id of [source.id, otherId])
			expect(() => service.delete("budget", id)).toThrow(status(409));
		const redTag = new TagService(db).create("budget", {
			name: "Red",
			color: "red",
		});
		expect(
			service.update("budget", source.id, {
				memo: "Updated",
				tagIds: [redTag.id],
			}),
		).toMatchObject({
			memo: "Updated",
			reconciled: true,
			tags: [{ id: redTag.id, name: "Red", color: "red", isArchived: false }],
		});
	});

	it("leaves a reconciled counterpart with a different date unchanged on a memo edit", () => {
		const source = create({ transferAccountId: savings });
		const otherId = source.transferTransactionId as string;
		db.update(transaction)
			.set({ date: later, cleared: true, reconciled: true })
			.where(eq(transaction.id, otherId))
			.run();
		const before = service.getById("budget", otherId);

		expect(
			service.update("budget", source.id, { memo: "Card payment" }),
		).toMatchObject({ date: cutoff, memo: "Card payment" });
		expect(service.getById("budget", otherId)).toEqual(before);
	});

	it("stops a counterpart from being reconciled when an override moves it to another account", () => {
		const source = create({ transferAccountId: savings });
		const otherId = source.transferTransactionId as string;
		db.update(transaction)
			.set({ cleared: true, reconciled: true })
			.where(eq(transaction.id, otherId))
			.run();
		const reserve = accounts.create("budget", {
			name: "Reserve",
			type: "savings",
		}).id;

		service.update(
			"budget",
			source.id,
			{ transferAccountId: reserve },
			"editor",
			{ reconciled: "override" },
		);

		expect(service.getById("budget", otherId)).toMatchObject({
			accountId: reserve,
			reconciled: false,
		});
	});

	it("applies all bulk actions atomically and deduplicates selected transfer pairs", () => {
		const tags = new TagService(db);
		const greenTag = tags.create("budget", { name: "Green", color: "green" });
		const redTag = tags.create("budget", { name: "Red", color: "red" });
		const open = create({ cleared: true });
		const settled = create({ accountId: savings, cleared: true });
		const other = service.create("other", {
			accountId: foreign,
			date: cutoff,
			amount: 10,
		});
		service.reconcile("budget", {
			accountId: savings,
			date: cutoff,
			statementBalance: -300,
		});
		const ids = [open.id, settled.id];
		expect(() =>
			service.bulkAction("budget", {
				action: "add_tags",
				tagIds: [redTag.id],
				transactionIds: [open.id, other.id],
			}),
		).toThrow(status(404));
		expect(() =>
			service.bulkAction("budget", {
				action: "set_cleared",
				cleared: false,
				transactionIds: ids,
			}),
		).toThrow(status(409));
		expect(() =>
			service.bulkAction("budget", { action: "delete", transactionIds: ids }),
		).toThrow(status(409));
		expect(service.getById("budget", open.id)).toEqual(open);
		expect(
			service.bulkAction("budget", {
				action: "set_review_status",
				reviewStatus: "needs_review",
				transactionIds: [...ids, open.id],
			}),
		).toEqual({ ok: true, count: 2 });
		service.bulkAction("budget", {
			action: "set_cleared",
			cleared: false,
			transactionIds: [open.id],
		});
		service.bulkAction("budget", {
			action: "add_tags",
			tagIds: [greenTag.id, redTag.id],
			transactionIds: ids,
		});
		service.bulkAction("budget", {
			action: "remove_tags",
			tagIds: [redTag.id],
			transactionIds: [open.id],
		});
		const transfer = create({
			transferAccountId: tracking,
			categoryId: "cat-budget",
		});
		const otherLeg = transfer.transferTransactionId as string;
		service.bulkAction("budget", {
			action: "set_category",
			categoryId: "fuel",
			transactionIds: [open.id, otherLeg],
		});
		expect(service.getById("budget", open.id)).toMatchObject({
			reviewStatus: "needs_review",
			cleared: false,
			tags: [{ id: greenTag.id, name: "Green", color: "green" }],
			categoryId: "fuel",
		});
		expect(service.getById("budget", settled.id).tags.map((t) => t.id)).toEqual(
			[greenTag.id, redTag.id],
		);
		expect(service.getById("budget", transfer.id).categoryId).toBe("fuel");
		expect(service.getById("budget", otherLeg).categoryId).toBeNull();
		const split = create({ splits: [{ categoryId: "fuel", amount: -300 }] });
		expect(() =>
			service.bulkAction("budget", {
				action: "set_category",
				categoryId: "cat-budget",
				transactionIds: [open.id, split.id],
			}),
		).toThrow(status(400));
		expect(service.getById("budget", open.id).categoryId).toBe("fuel");
		expect(
			service.bulkAction("budget", {
				action: "delete",
				transactionIds: [transfer.id, otherLeg],
			}).count,
		).toBe(2);
		expect(() => service.getById("budget", otherLeg)).toThrow(status(404));
	});

	it("uses a fixed number of grouped reads and writes for bulk categorization and deletion of transfers", () => {
		const transfers = Array.from({ length: 7 }, () =>
			create({ transferAccountId: tracking, categoryId: "cat-budget" }),
		);
		const single = [transfers[0].transferTransactionId as string];
		const many = transfers
			.slice(1)
			.map(({ transferTransactionId }) => transferTransactionId as string);
		const prepare = vi.spyOn(Database.prototype, "prepare");
		const count = (statement: RegExp) =>
			prepare.mock.calls.filter(([query]) => statement.test(query.trim()))
				.length;
		try {
			const categorize = (transactionIds: string[]) =>
				service.bulkAction("budget", {
					action: "set_category",
					transactionIds,
					categoryId: "fuel",
				});
			categorize(single);
			const categoryReads = count(/^select\b/i);
			prepare.mockClear();
			categorize(many);
			expect(categoryReads).toBeGreaterThan(0);
			expect(count(/^select\b/i)).toBe(categoryReads);
			expect(count(/^update\b/i)).toBe(2);
			expect(service.getById("budget", transfers[6].id).categoryId).toBe(
				"fuel",
			);

			const remove = (transactionIds: string[]) =>
				service.bulkAction("budget", {
					action: "delete",
					transactionIds,
				});
			prepare.mockClear();
			remove(single);
			const deleteReads = count(/^select\b/i);
			prepare.mockClear();
			remove(many);
			expect(deleteReads).toBeGreaterThan(0);
			expect(count(/^select\b/i)).toBe(deleteReads);
			expect(count(/^delete\b/i)).toBe(1);
			expect(service.list("budget").transactions).toEqual([]);
		} finally {
			prepare.mockRestore();
		}
	});

	it("validates unselected counterpart ownership and reconciliation before bulk writing", () => {
		const transfer = create({ transferAccountId: savings, cleared: true });
		const counterpartId = transfer.transferTransactionId as string;
		const open = create();
		service.reconcile("budget", {
			accountId: checking,
			date: cutoff,
			statementBalance: -300,
		});
		expect(() =>
			service.bulkAction("budget", {
				action: "delete",
				transactionIds: [open.id, counterpartId],
			}),
		).toThrow(status(409));
		expect(() =>
			service.bulkAction("budget", {
				action: "set_category",
				categoryId: "cat-other",
				transactionIds: [open.id, counterpartId],
			}),
		).toThrow(status(404));
		service.bulkAction("budget", {
			action: "set_cleared",
			cleared: false,
			transactionIds: [counterpartId],
		});
		expect(service.getById("budget", transfer.id)).toMatchObject({
			cleared: true,
			reconciled: true,
		});
		const foreignRow = service.create("other", {
			accountId: foreign,
			date: cutoff,
			amount: 300,
		});
		db.update(transaction)
			.set({ transferTransactionId: foreignRow.id })
			.where(eq(transaction.id, counterpartId))
			.run();
		expect(() =>
			service.bulkAction("budget", {
				action: "set_review_status",
				reviewStatus: "needs_review",
				transactionIds: [open.id, counterpartId],
			}),
		).toThrow(status(404));
		expect(service.getById("budget", open.id)).toEqual(open);
	});

	it("rolls back earlier category updates if a later one fails in the same bulk action", () => {
		const a = create();
		const b = create();
		db.run(sql`create trigger reject_second_category before update of category_id on "transaction"
			when exists (select 1 from "transaction" where category_id = new.category_id)
			begin select raise(abort, 'rejected second category'); end`);
		expect(() =>
			service.bulkAction("budget", {
				action: "set_category",
				categoryId: "fuel",
				transactionIds: [a.id, b.id],
			}),
		).toThrow("rejected second category");
		expect(service.getById("budget", a.id)).toEqual(a);
		expect(service.getById("budget", b.id)).toEqual(b);
	});

	it("filters by direct and split categories, dates, IDs, states and literal search", () => {
		const first = create({
			payeeName: "Local store",
			categoryId: "cat-budget",
			memo: "100% local",
			cleared: true,
		});
		const child = create({
			accountId: savings,
			splits: [{ categoryId: "cat-budget", amount: -300, memo: "100% split" }],
			reviewStatus: "needs_review",
		});
		const newest = create({ date: later, categoryId: "fuel" });
		service.reconcile("budget", {
			accountId: checking,
			date: cutoff,
			statementBalance: -300,
		});
		const list = (filter: TransactionListFilter) =>
			service.list("budget", filter).transactions.map(({ id }) => id);
		expect(list({ categoryId: "cat-budget" })).toEqual(
			expect.arrayContaining([first.id, child.id]),
		);
		expect(list({ search: "100%" })).toEqual(
			expect.arrayContaining([first.id, child.id]),
		);
		expect(list({ search: "GROCERIES", accountId: savings })).toEqual([
			child.id,
		]);
		expect(
			list({
				payeeId: first.payeeId as string,
				startDate: cutoff,
				endDate: cutoff,
				reviewStatus: "reviewed",
				cleared: true,
				reconciled: true,
			}),
		).toEqual([first.id]);
		expect(
			list({
				endDate: cutoff,
				reviewStatus: "needs_review",
				cleared: false,
				reconciled: false,
			}),
		).toEqual([child.id]);
		expect(list({ startDate: later })).toEqual([newest.id]);
		expect(() => list({ cursor: "garbage" })).toThrow(status(400));
		expect(() => list({ startDate: later, endDate: cutoff })).toThrow(
			status(400),
		);
	});

	it("filters by payee on the transaction or any of its split lines", () => {
		const store = payees.findOrCreateByName("budget", "Store");
		const direct = create({ payeeId: store.id });
		const split = create({
			payeeName: "Warehouse",
			splits: [
				{ payeeId: store.id, categoryId: "fuel", amount: -100 },
				{ categoryId: "cat-budget", amount: -200 },
			],
		});
		create({ payeeName: "Elsewhere" });

		expect(
			service
				.list("budget", { payeeId: store.id })
				.transactions.map(({ id }) => id)
				.sort(),
		).toEqual([direct.id, split.id].sort());
	});

	it("paginates by date, then timestamp, then id without duplicate or omitted tied rows", () => {
		const a = create();
		const b = create();
		const c = create();
		const d = create({ date: later });
		db.update(transaction)
			.set({ createdAt: new Date(1000) })
			.where(inArray(transaction.id, [a.id, b.id]))
			.run();
		db.update(transaction)
			.set({ createdAt: new Date(2000) })
			.where(inArray(transaction.id, [c.id]))
			.run();
		const first = service.list("budget", { limit: 2 });
		const second = service.list("budget", {
			limit: 1,
			cursor: first.nextCursor as string,
		});
		const third = service.list("budget", {
			limit: 2,
			cursor: second.nextCursor as string,
		});
		expect(
			[
				...first.transactions,
				...second.transactions,
				...third.transactions,
			].map(({ id }) => id),
		).toEqual([d.id, c.id, ...[a.id, b.id].sort().reverse()]);
		expect(third.nextCursor).toBeNull();
	});

	it("enforces mode-aware transfer boundaries across create, update, and bulk-categorize", () => {
		// Set up a Forecast Mode budget alongside the default Zero-Based Mode budget
		db.insert(budget)
			.values({
				id: "forecast-budget",
				name: "Forecast",
				mode: "forecast",
				createdBy: "owner",
			})
			.run();
		db.insert(categoryGroup)
			.values({
				id: "group-forecast",
				budgetId: "forecast-budget",
				name: "Everyday",
				kind: "expense",
			})
			.run();
		db.insert(category)
			.values({
				id: "cat-forecast",
				groupId: "group-forecast",
				name: "Investing",
			})
			.run();
		const forecastChecking = accounts.create("forecast-budget", {
			name: "Checking",
			type: "checking",
		}).id;
		const forecastSavings = accounts.create("forecast-budget", {
			name: "Savings",
			type: "savings",
		}).id;
		const forecastTracking = accounts.create("forecast-budget", {
			name: "Brokerage",
			type: "other_asset",
		}).id;

		// 1. Budget <-> Budget transfers stay budget-neutral and uncategorized in both modes
		const zbInternal = create({
			transferAccountId: savings,
			categoryId: "cat-budget",
		});
		expect(zbInternal.categoryId).toBeNull();
		expect(
			service.getById("budget", zbInternal.transferTransactionId as string)
				.categoryId,
		).toBeNull();
		service.bulkAction("budget", {
			action: "set_category",
			categoryId: "fuel",
			transactionIds: [zbInternal.id],
		});
		expect(service.getById("budget", zbInternal.id).categoryId).toBeNull();
		expect(
			service.getById("budget", zbInternal.transferTransactionId as string)
				.categoryId,
		).toBeNull();

		const forecastInternal = service.create("forecast-budget", {
			accountId: forecastChecking,
			transferAccountId: forecastSavings,
			date: cutoff,
			amount: -500,
			categoryId: "cat-forecast",
		});
		expect(forecastInternal.categoryId).toBeNull();
		expect(
			service.getById(
				"forecast-budget",
				forecastInternal.transferTransactionId as string,
			).categoryId,
		).toBeNull();
		service.update("forecast-budget", forecastInternal.id, {
			categoryId: "cat-forecast",
		});
		expect(
			service.getById("forecast-budget", forecastInternal.id).categoryId,
		).toBeNull();
		service.bulkAction("forecast-budget", {
			action: "set_category",
			categoryId: "cat-forecast",
			transactionIds: [forecastInternal.id],
		});
		expect(
			service.getById("forecast-budget", forecastInternal.id).categoryId,
		).toBeNull();

		// 2. Zero-Based Mode rejects uncategorized cross-boundary transfers on create, update, and bulk-categorize
		expect(() => create({ transferAccountId: tracking })).toThrow(status(422));
		expect(() =>
			create({ transferAccountId: tracking, categoryId: null }),
		).toThrow(status(422));
		expect(() =>
			create({ accountId: tracking, transferAccountId: checking }),
		).toThrow(status(422));

		const zbCross = create({
			transferAccountId: tracking,
			categoryId: "cat-budget",
		});
		const zbCrossTrackingId = zbCross.transferTransactionId as string;
		expect(zbCross.categoryId).toBe("cat-budget");
		expect(service.getById("budget", zbCrossTrackingId).categoryId).toBeNull();

		// Updating metadata from either leg preserves category and succeeds
		expect(
			service.update("budget", zbCrossTrackingId, { memo: "Monthly contrib" })
				.memo,
		).toBe("Monthly contrib");
		expect(service.getById("budget", zbCross.id).categoryId).toBe("cat-budget");

		// Clearing category on update from either leg fails with 422
		expect(() =>
			service.update("budget", zbCross.id, { categoryId: null }),
		).toThrow(status(422));
		expect(() =>
			service.update("budget", zbCrossTrackingId, { categoryId: null }),
		).toThrow(status(422));
		expect(service.getById("budget", zbCross.id).categoryId).toBe("cat-budget");

		// Converting Budget <-> Budget or uncategorized regular entry to cross-boundary without category fails with 422
		expect(() =>
			service.update("budget", zbInternal.id, { transferAccountId: tracking }),
		).toThrow(status(422));
		const uncategorizedRegular = create({ categoryId: null });
		expect(() =>
			service.update("budget", uncategorizedRegular.id, {
				transferAccountId: tracking,
			}),
		).toThrow(status(422));
		expect(
			service.update("budget", uncategorizedRegular.id, {
				transferAccountId: tracking,
				categoryId: "fuel",
			}).categoryId,
		).toBe("fuel");

		// Bulk-clearing category when selection includes a cross-boundary transfer (either leg) fails atomically with 422
		const categorizedRegular = create({ categoryId: "fuel" });
		for (const legId of [zbCross.id, zbCrossTrackingId]) {
			expect(() =>
				service.bulkAction("budget", {
					action: "set_category",
					categoryId: null,
					transactionIds: [categorizedRegular.id, legId],
				}),
			).toThrow(status(422));
			expect(service.getById("budget", categorizedRegular.id).categoryId).toBe(
				"fuel",
			);
			expect(service.getById("budget", zbCross.id).categoryId).toBe(
				"cat-budget",
			);
		}

		// 3. Forecast Mode allows optional categorization on create, update, and bulk-categorize
		const forecastUncat = service.create("forecast-budget", {
			accountId: forecastChecking,
			transferAccountId: forecastTracking,
			date: cutoff,
			amount: -1000,
		});
		const forecastUncatTrackingId =
			forecastUncat.transferTransactionId as string;
		expect(forecastUncat.categoryId).toBeNull();
		expect(
			service.getById("forecast-budget", forecastUncatTrackingId).categoryId,
		).toBeNull();

		const forecastFromTracking = service.create("forecast-budget", {
			accountId: forecastTracking,
			transferAccountId: forecastChecking,
			date: cutoff,
			amount: -400,
		});
		expect(forecastFromTracking.categoryId).toBeNull();
		expect(
			service.getById(
				"forecast-budget",
				forecastFromTracking.transferTransactionId as string,
			).categoryId,
		).toBeNull();

		// Can categorize and then clear category via update and bulk-categorize in Forecast Mode
		service.update("forecast-budget", forecastUncat.id, {
			categoryId: "cat-forecast",
		});
		expect(
			service.getById("forecast-budget", forecastUncat.id).categoryId,
		).toBe("cat-forecast");
		expect(
			service.getById("forecast-budget", forecastUncatTrackingId).categoryId,
		).toBeNull();

		service.update("forecast-budget", forecastUncatTrackingId, {
			categoryId: null,
		});
		expect(
			service.getById("forecast-budget", forecastUncat.id).categoryId,
		).toBeNull();

		service.bulkAction("forecast-budget", {
			action: "set_category",
			categoryId: "cat-forecast",
			transactionIds: [forecastUncatTrackingId],
		});
		expect(
			service.getById("forecast-budget", forecastUncat.id).categoryId,
		).toBe("cat-forecast");

		service.bulkAction("forecast-budget", {
			action: "set_category",
			categoryId: null,
			transactionIds: [forecastUncatTrackingId],
		});
		expect(
			service.getById("forecast-budget", forecastUncat.id).categoryId,
		).toBeNull();
	});

	it("enforces Review Queue invariants: never auto-clears needs_review on edits, clears reviewNote when marked reviewed, protects opening/adjustment entries, and validates reviewerId", () => {
		db.insert(user)
			.values([
				{ id: "editor-u", name: "Editor", email: "editor@example.com" },
				{ id: "viewer-u", name: "Viewer", email: "viewer@example.com" },
				{ id: "outsider-u", name: "Outsider", email: "outsider@example.com" },
			])
			.run();
		db.insert(budgetMember)
			.values([
				{ id: "bm-owner", budgetId: "budget", userId: "owner", role: "owner" },
				{
					id: "bm-editor",
					budgetId: "budget",
					userId: "editor-u",
					role: "editor",
				},
				{
					id: "bm-viewer",
					budgetId: "budget",
					userId: "viewer-u",
					role: "viewer",
				},
			])
			.run();

		// A categorized create is reviewed with null reviewerId and null reviewNote
		const normal = create({ categoryId: "cat-budget" });
		expect(normal).toMatchObject({
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
		});
		// An uncategorized manual entry is flagged (autoFlagUncategorized defaults on)
		expect(create()).toMatchObject({
			reviewStatus: "needs_review",
			reviewerId: null,
		});

		// Creating with needs_review + reviewNote + valid editor reviewer persists them
		const flagged = create({
			payeeName: "Corner Market",
			categoryId: "cat-budget",
			reviewStatus: "needs_review",
			reviewerId: "editor-u",
			reviewNote: "  Split groceries & household?  ",
		});
		expect(flagged).toMatchObject({
			reviewStatus: "needs_review",
			reviewerId: "editor-u",
			reviewNote: "Split groceries & household?",
		});

		// Editing payee, category, memo, amount, date, cleared, tags, and splits NEVER silently clears needs_review or reviewNote
		const tagService = new TagService(db);
		const reviewBlueTag = tagService.create("budget", {
			name: "Review Blue",
			color: "blue",
		});
		const reviewGreenTag = tagService.create("budget", {
			name: "Review Green",
			color: "green",
		});
		const afterFieldEdits = service.update("budget", flagged.id, {
			payeeName: "Whole Foods",
			categoryId: "fuel",
			memo: "Receipt confirmed",
			amount: -450,
			date: later,
			cleared: true,
			tagIds: [reviewBlueTag.id],
		});
		expect(afterFieldEdits).toMatchObject({
			reviewStatus: "needs_review",
			reviewerId: "editor-u",
			reviewNote: "Split groceries & household?",
		});

		const afterSplitEdit = service.update("budget", flagged.id, {
			categoryId: null,
			splits: [
				{ categoryId: "cat-budget", amount: -300 },
				{ categoryId: "fuel", amount: -150 },
			],
		});
		expect(afterSplitEdit).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Split groceries & household?",
		});

		// Bulk categorize / bulk clear / bulk tag actions also never silently clear needs_review
		service.bulkAction("budget", {
			action: "add_tags",
			tagIds: [reviewGreenTag.id],
			transactionIds: [flagged.id],
		});
		service.bulkAction("budget", {
			action: "remove_tags",
			tagIds: [reviewBlueTag.id],
			transactionIds: [flagged.id],
		});
		expect(service.getById("budget", flagged.id)).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Split groceries & household?",
		});

		// Explicitly marking reviewed clears reviewNote (even if reviewNote is also passed)
		const reviewed = service.update("budget", flagged.id, {
			reviewStatus: "reviewed",
			reviewNote: "Should be cleared",
		});
		expect(reviewed).toMatchObject({
			reviewStatus: "reviewed",
			reviewNote: null,
		});

		// Bulk set_review_status to needs_review + set_review_note + bulk set_review_status to reviewed clears reviewNote
		service.bulkAction("budget", {
			action: "set_review_status",
			reviewStatus: "needs_review",
			reviewNote: "Check both receipts",
			transactionIds: [normal.id, flagged.id],
		});
		expect(service.getById("budget", normal.id)).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Check both receipts",
		});
		expect(service.getById("budget", flagged.id)).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Check both receipts",
		});

		service.bulkAction("budget", {
			action: "set_review_note",
			reviewNote: "Updated bulk note",
			transactionIds: [normal.id, flagged.id],
		});
		expect(service.getById("budget", normal.id).reviewNote).toBe(
			"Updated bulk note",
		);
		expect(service.getById("budget", flagged.id).reviewNote).toBe(
			"Updated bulk note",
		);

		service.bulkAction("budget", {
			action: "set_review_status",
			reviewStatus: "reviewed",
			transactionIds: [normal.id, flagged.id],
		});
		expect(service.getById("budget", normal.id)).toMatchObject({
			reviewStatus: "reviewed",
			reviewNote: null,
		});
		expect(service.getById("budget", flagged.id)).toMatchObject({
			reviewStatus: "reviewed",
			reviewNote: null,
		});

		// Opening and adjustment entries are always reviewed and cannot enter needs_review or take a reviewNote
		const openedAccount = accounts.create("budget", {
			name: "Opening Test",
			type: "checking",
			openingBalance: 1000,
			openingDate: cutoff,
		});
		const openingTx = service.list("budget", {
			accountId: openedAccount.id,
		}).transactions[0];
		expect(openingTx).toMatchObject({
			entryKind: "opening",
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
		});

		const reconciledResult = service.reconcile("budget", {
			accountId: openedAccount.id,
			date: cutoff,
			statementBalance: 1200,
			createAdjustment: true,
		});
		const adjustmentTx = service.getById(
			"budget",
			reconciledResult.adjustmentTransactionId as string,
		);
		expect(adjustmentTx).toMatchObject({
			entryKind: "adjustment",
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
		});

		for (const protectedTx of [openingTx, adjustmentTx]) {
			expect(() =>
				service.update("budget", protectedTx.id, {
					reviewStatus: "needs_review",
				}),
			).toThrow(status(422));
			expect(() =>
				service.update("budget", protectedTx.id, {
					reviewNote: "Cannot note opening/adjustment",
				}),
			).toThrow(status(422));
			expect(() =>
				service.update("budget", protectedTx.id, {
					reviewerId: "editor-u",
				}),
			).toThrow(status(422));
			expect(() =>
				service.bulkAction("budget", {
					action: "set_review_status",
					reviewStatus: "needs_review",
					transactionIds: [normal.id, protectedTx.id],
				}),
			).toThrow(status(422));
			expect(() =>
				service.bulkAction("budget", {
					action: "set_review_note",
					reviewNote: "Bulk note",
					transactionIds: [normal.id, protectedTx.id],
				}),
			).toThrow(status(422));
			expect(service.getById("budget", normal.id).reviewStatus).toBe(
				"reviewed",
			);
			expect(service.getById("budget", protectedTx.id).reviewStatus).toBe(
				"reviewed",
			);
		}

		// Reviewer validation: unknown/non-member user rejected with 404, viewer rejected with 422, deleting reviewer sets null
		expect(() => create({ reviewerId: "missing-user" })).toThrow(status(404));
		expect(() => create({ reviewerId: "outsider-u" })).toThrow(status(404));
		expect(() => create({ reviewerId: "viewer-u" })).toThrow(status(422));
		expect(() =>
			service.update("budget", normal.id, { reviewerId: "viewer-u" }),
		).toThrow(status(422));
		expect(
			service.update("budget", normal.id, { reviewerId: "editor-u" })
				.reviewerId,
		).toBe("editor-u");

		db.delete(user).where(eq(user.id, "editor-u")).run();
		expect(service.getById("budget", normal.id).reviewerId).toBeNull();
	});

	it("supports toggling isHidden on normal and reconciled transactions while rejecting opening and adjustment entries", () => {
		const accountWithOpening = accounts.create("budget", {
			name: "Opening Checking",
			type: "checking",
			openingBalance: 10000,
			openingDate: cutoff,
		});
		const opening = service.list("budget", {
			accountId: accountWithOpening.id,
		}).transactions[0];
		expect(opening.entryKind).toBe("opening");
		expect(opening.isHidden).toBe(false);

		const normal = create({
			accountId: accountWithOpening.id,
			amount: -500,
			cleared: true,
		});
		expect(normal.isHidden).toBe(false);

		// Can create directly as hidden
		const createdHidden = create({
			accountId: accountWithOpening.id,
			amount: -200,
			isHidden: true,
		});
		expect(createdHidden.isHidden).toBe(true);

		// Can toggle isHidden on normal transaction
		expect(
			service.update("budget", normal.id, { isHidden: true }).isHidden,
		).toBe(true);
		expect(
			service.update("budget", normal.id, { isHidden: false }).isHidden,
		).toBe(false);

		// Reconcile and generate a reconciliation adjustment entry
		const reconcileResult = service.reconcile("budget", {
			accountId: accountWithOpening.id,
			date: cutoff,
			statementBalance: 9600,
			createAdjustment: true,
		});
		const adjustmentId = reconcileResult.adjustmentTransactionId as string;
		const adjustment = service.getById("budget", adjustmentId);
		expect(adjustment.entryKind).toBe("adjustment");
		expect(adjustment.isHidden).toBe(false);

		// Reconciled normal transactions CAN still toggle isHidden (visibility metadata, not accounting fact)
		expect(
			service.update("budget", normal.id, { isHidden: true }).isHidden,
		).toBe(true);
		expect(service.getById("budget", normal.id).reconciled).toBe(true);

		// Hidden transactions remain included in account balances and reconciliation
		const summary = accounts.getById("budget", accountWithOpening.id);
		expect(summary.workingBalance).toBe(10000 - 500 - 200 + 100);
		expect(summary.clearedBalance).toBe(9600);

		// Opening and adjustment entries cannot toggle isHidden via update
		expect(() =>
			service.update("budget", opening.id, { isHidden: true }),
		).toThrow(status(422));
		expect(() =>
			service.update("budget", opening.id, { isHidden: false }),
		).toThrow(status(422));
		expect(() =>
			service.update("budget", adjustment.id, { isHidden: true }),
		).toThrow(status(422));

		// Non-hide edits on opening balance still work cleanly
		expect(
			service.update("budget", opening.id, { memo: "Initial deposit" }).memo,
		).toBe("Initial deposit");
		expect(service.getById("budget", opening.id).isHidden).toBe(false);

		// Bulk set_hidden works on normal transactions and atomically rejects if opening or adjustment is included
		const bulkTarget = create({
			accountId: accountWithOpening.id,
			amount: -100,
		});
		service.bulkAction("budget", {
			action: "set_hidden",
			isHidden: true,
			transactionIds: [bulkTarget.id],
		});
		expect(service.getById("budget", bulkTarget.id).isHidden).toBe(true);

		expect(() =>
			service.bulkAction("budget", {
				action: "set_hidden",
				isHidden: false,
				transactionIds: [bulkTarget.id, opening.id],
			}),
		).toThrow(status(422));
		expect(service.getById("budget", bulkTarget.id).isHidden).toBe(true);

		expect(() =>
			service.bulkAction("budget", {
				action: "set_hidden",
				isHidden: true,
				transactionIds: [bulkTarget.id, adjustment.id],
			}),
		).toThrow(status(422));
	});

	it("filters list by isHidden and reports accurate hiddenCount across filters and pagination", () => {
		const visible1 = create({ memo: "alpha visible", date: cutoff });
		const visible2 = create({ memo: "alpha visible 2", date: later });
		const hidden1 = create({
			memo: "alpha hidden",
			date: cutoff,
			isHidden: true,
		});
		const hidden2 = create({
			memo: "beta hidden",
			date: later,
			isHidden: true,
		});

		// Default omitted isHidden returns all rows and reports hiddenCount = 2
		const all = service.list("budget", { accountId: checking });
		expect(all.transactions.map((t) => t.id)).toEqual(
			expect.arrayContaining([
				visible1.id,
				visible2.id,
				hidden1.id,
				hidden2.id,
			]),
		);
		expect(all.hiddenCount).toBe(2);

		// Filtering isHidden: false returns only visible rows while still reporting hiddenCount = 2 even when paginated
		const visibleOnly = service.list("budget", {
			accountId: checking,
			isHidden: false,
			limit: 1,
		});
		expect(visibleOnly.transactions).toHaveLength(1);
		expect(visibleOnly.transactions[0].isHidden).toBe(false);
		expect(visibleOnly.nextCursor).not.toBeNull();
		expect(visibleOnly.hiddenCount).toBe(2);

		// Filtering isHidden: true returns only hidden rows
		const hiddenOnly = service.list("budget", {
			accountId: checking,
			isHidden: true,
		});
		expect(hiddenOnly.transactions.map((t) => t.id)).toEqual(
			expect.arrayContaining([hidden1.id, hidden2.id]),
		);
		expect(hiddenOnly.hiddenCount).toBe(2);

		// Search narrows hiddenCount to hidden rows matching the active search filter
		const alphaOnly = service.list("budget", {
			accountId: checking,
			isHidden: false,
			search: "alpha",
		});
		expect(alphaOnly.transactions.map((t) => t.id)).toEqual(
			expect.arrayContaining([visible1.id, visible2.id]),
		);
		expect(alphaOnly.hiddenCount).toBe(1);
	});

	it("preserves immutable originalStatement across edits, rejects update mutations, and matches it in register search", () => {
		const manual = create({ payeeName: "Cash Coffee" });
		expect(manual.originalStatement).toBeNull();

		const imported = create({
			payeeName: "SQ *BLUE BOTTLE #42",
			originalStatement: "SQ *BLUE BOTTLE 100% #42",
			memo: "Initial raw memo",
			categoryId: "cat-budget",
		});
		expect(imported.originalStatement).toBe("SQ *BLUE BOTTLE 100% #42");

		// Editing Payee, memo, category, cleared, reviewStatus, tags, amount, date, splits never alters originalStatement
		const blueTag = new TagService(db).create("budget", {
			name: "Blue",
			color: "blue",
		});
		const edited = service.update("budget", imported.id, {
			payeeName: "Blue Bottle Coffee",
			memo: null,
			categoryId: "fuel",
			cleared: true,
			reviewStatus: "needs_review",
			tagIds: [blueTag.id],
			amount: -450,
			date: later,
		});
		expect(edited).toMatchObject({
			payeeName: "Blue Bottle Coffee",
			memo: null,
			categoryId: "fuel",
			originalStatement: "SQ *BLUE BOTTLE 100% #42",
		});

		// Splits and transfer link updates also preserve originalStatement
		const splitEdited = service.update("budget", imported.id, {
			categoryId: null,
			splits: [
				{ categoryId: "cat-budget", amount: -200 },
				{ categoryId: "fuel", amount: -250 },
			],
		});
		expect(splitEdited.originalStatement).toBe("SQ *BLUE BOTTLE 100% #42");

		const transferEdited = service.update("budget", imported.id, {
			splits: [],
			transferAccountId: savings,
		});
		expect(transferEdited.originalStatement).toBe("SQ *BLUE BOTTLE 100% #42");
		// Newly created counterpart leg does not copy originalStatement
		expect(
			service.getById("budget", transferEdited.transferTransactionId as string)
				.originalStatement,
		).toBeNull();

		service.update("budget", imported.id, {
			transferAccountId: null,
			categoryId: "fuel",
		});

		// Bulk actions preserve originalStatement
		service.bulkAction("budget", {
			action: "set_category",
			categoryId: "cat-budget",
			transactionIds: [imported.id],
		});
		expect(service.getById("budget", imported.id).originalStatement).toBe(
			"SQ *BLUE BOTTLE 100% #42",
		);

		// Attempting to pass originalStatement on update is rejected with 422 and never mutates stored value
		for (const attempt of [
			{ originalStatement: "Tampered Statement" },
			{ originalStatement: "SQ *BLUE BOTTLE 100% #42" },
			{ originalStatement: "" },
			{ originalStatement: null },
			{ payeeName: "Should Not Apply", originalStatement: "Tampered" },
		]) {
			expect(() =>
				service.update(
					"budget",
					imported.id,
					attempt as unknown as Parameters<TransactionService["update"]>[2],
				),
			).toThrow(status(422));
		}
		expect(service.getById("budget", imported.id)).toMatchObject({
			payeeName: "Blue Bottle Coffee",
			originalStatement: "SQ *BLUE BOTTLE 100% #42",
		});

		// Register search matches originalStatement case-insensitively and literally even after Payee rename & cleared memo
		const searchIds = (search: string) =>
			service.list("budget", { search }).transactions.map(({ id }) => id);
		expect(searchIds("sq *blue")).toEqual([imported.id]);
		expect(searchIds("100% #42")).toEqual([imported.id]);
		expect(searchIds("Cash Coffee")).toEqual([manual.id]);

		// Forecast Mode preserves the exact same immutability and search behavior
		db.insert(budget)
			.values({
				id: "forecast-orig",
				name: "Forecast",
				mode: "forecast",
				createdBy: "owner",
			})
			.run();
		const forecastChecking = accounts.create("forecast-orig", {
			name: "Checking",
			type: "checking",
		}).id;
		const forecastTx = service.create("forecast-orig", {
			accountId: forecastChecking,
			date: cutoff,
			amount: -1200,
			payeeName: "AMZN MKTP US*2K4H",
			originalStatement: "AMZN MKTP US*2K4H",
		});
		expect(
			service.update("forecast-orig", forecastTx.id, { payeeName: "Amazon" })
				.originalStatement,
		).toBe("AMZN MKTP US*2K4H");
		expect(() =>
			service.update("forecast-orig", forecastTx.id, {
				originalStatement: null,
			} as unknown as Parameters<TransactionService["update"]>[2]),
		).toThrow(status(422));
		expect(
			service
				.list("forecast-orig", { search: "MKTP US*2K4H" })
				.transactions.map(({ id }) => id),
		).toEqual([forecastTx.id]);
	});

	it("attaches multiple tags to transactions and split lines, validates budget ownership and RBAC, and supports ANY/ALL/Exclude filtering", () => {
		const tags = new TagService(db);
		const tax = tags.create("budget", { name: "Tax", color: "purple" });
		const business = tags.create("budget", {
			name: "Business",
			color: "teal",
		});
		const travel = tags.create("budget", { name: "Travel", color: "orange" });
		const legacy = tags.create("budget", { name: "Legacy", color: "slate" });
		const foreignTag = tags.create("other", { name: "Foreign", color: "red" });

		// Reject foreign-budget tags on transaction, split, and bulk writes
		expect(() => create({ tagIds: [foreignTag.id] })).toThrow(status(404));
		expect(() =>
			create({
				splits: [
					{ categoryId: "cat-budget", amount: -150, tagIds: [foreignTag.id] },
					{ categoryId: "fuel", amount: -150 },
				],
			}),
		).toThrow(status(404));

		// Viewer role is blocked from mutations (403); Owner & Editor succeed
		expect(() =>
			service.create(
				"budget",
				{ accountId: checking, date: cutoff, amount: -100, tagIds: [tax.id] },
				"viewer",
			),
		).toThrow(status(403));

		const txBoth = service.create(
			"budget",
			{
				accountId: checking,
				date: "2026-03-01",
				amount: -500,
				categoryId: "cat-budget",
				tagIds: [business.id, tax.id, tax.id],
			},
			"owner",
		);
		expect(txBoth.tags).toEqual([
			{ id: tax.id, name: "Tax", color: "purple", isArchived: false },
			{ id: business.id, name: "Business", color: "teal", isArchived: false },
		]);

		const txSplit = create({
			date: "2026-03-02",
			amount: -400,
			tagIds: [travel.id],
			splits: [
				{ categoryId: "cat-budget", amount: -250, tagIds: [tax.id] },
				{ categoryId: "fuel", amount: -150, tagIds: [business.id, legacy.id] },
			],
		});
		expect(txSplit.tags.map((t) => t.id)).toEqual([travel.id]);
		const splitByCat = (
			tx: ReturnType<TransactionService["getById"]>,
			catId: string,
		) => tx.splits.find((s) => s.categoryId === catId);
		expect(splitByCat(txSplit, "cat-budget")?.tags.map((t) => t.id)).toEqual([
			tax.id,
		]);
		expect(splitByCat(txSplit, "fuel")?.tags.map((t) => t.id)).toEqual([
			business.id,
			legacy.id,
		]);

		const txOnlyTax = create({
			date: "2026-03-03",
			amount: -200,
			categoryId: "fuel",
			tagIds: [tax.id],
		});
		const txUntagged = create({
			date: "2026-03-04",
			amount: -100,
			categoryId: "fuel",
		});

		// Viewer blocked on update, bulkAction, delete
		expect(() =>
			service.update("budget", txUntagged.id, { tagIds: [tax.id] }, "viewer"),
		).toThrow(status(403));
		expect(() =>
			service.bulkAction(
				"budget",
				{
					action: "add_tags",
					tagIds: [tax.id],
					transactionIds: [txUntagged.id],
				},
				"viewer",
			),
		).toThrow(status(403));
		expect(() => service.delete("budget", txUntagged.id, "viewer")).toThrow(
			status(403),
		);

		// Archiving a tag preserves it on historical rows and splits
		tags.update("budget", legacy.id, { isArchived: true });
		const refreshedSplit = service.getById("budget", txSplit.id);
		expect(splitByCat(refreshedSplit, "fuel")?.tags).toEqual([
			{ id: business.id, name: "Business", color: "teal", isArchived: false },
			{ id: legacy.id, name: "Legacy", color: "slate", isArchived: true },
		]);

		// ANY filter matches transactions and splits carrying any selected tag
		const listIds = (filter: Parameters<TransactionService["list"]>[1]) =>
			service.list("budget", filter).transactions.map((t) => t.id);

		expect(
			listIds({ tagIds: [business.id, travel.id], tagFilterMode: "any" }),
		).toEqual([txSplit.id, txBoth.id]);
		expect(listIds({ tagIds: [legacy.id] })).toEqual([txSplit.id]);

		// ALL filter requires every requested tag across transaction + its splits
		expect(
			listIds({ tagIds: [tax.id, business.id], tagFilterMode: "all" }),
		).toEqual([txSplit.id, txBoth.id]);
		expect(
			listIds({
				tagIds: [tax.id, business.id, travel.id],
				tagFilterMode: "all",
			}),
		).toEqual([txSplit.id]);

		// Exclude filter omits transactions where the row or any split carries a selected tag
		expect(
			listIds({ tagIds: [business.id], tagFilterMode: "exclude" }),
		).toEqual([txUntagged.id, txOnlyTax.id]);
		expect(
			listIds({ tagIds: [tax.id, travel.id], tagFilterMode: "exclude" }),
		).toEqual([txUntagged.id]);

		// Bulk remove_tags also strips matching tags from split lines
		service.bulkAction("budget", {
			action: "remove_tags",
			tagIds: [business.id],
			transactionIds: [txSplit.id],
		});
		const afterBulkRemove = service.getById("budget", txSplit.id);
		expect(
			splitByCat(afterBulkRemove, "cat-budget")?.tags.map((t) => t.id),
		).toEqual([tax.id]);
		expect(splitByCat(afterBulkRemove, "fuel")?.tags.map((t) => t.id)).toEqual([
			legacy.id,
		]);

		// Foreign tag rejected in bulk actions
		expect(() =>
			service.bulkAction("budget", {
				action: "add_tags",
				tagIds: [foreignTag.id],
				transactionIds: [txUntagged.id],
			}),
		).toThrow(status(404));

		// Deleting a tag cascades cleanly off transactions and split lines
		const deleteResult = tags.delete("budget", tax.id, "owner");
		expect(deleteResult.removedUsageCount).toBe(3);
		expect(service.getById("budget", txBoth.id).tags.map((t) => t.id)).toEqual([
			business.id,
		]);
		expect(
			splitByCat(service.getById("budget", txSplit.id), "cat-budget")?.tags,
		).toEqual([]);
		expect(service.getById("budget", txOnlyTax.id).tags).toEqual([]);
	});
	describe("Attachment counts and the Has Attachments filter", () => {
		function attach(transactionId: string, count: number) {
			for (let n = 0; n < count; n++) {
				const attachmentId = `${transactionId}-att-${n}`;
				db.insert(transactionAttachment)
					.values({
						id: attachmentId,
						budgetId: "budget",
						transactionId,
						filename: `${attachmentId}.png`,
						mimeType: "image/png",
						sizeBytes: 8,
						storageKey: `budget/${attachmentId}`,
						sha256: attachmentId,
					})
					.run();
			}
		}

		it("counts each row's Attachments in the list response, zero for none", () => {
			const none = create({ date: "2026-02-01" });
			const one = create({ date: "2026-02-02" });
			const three = create({ date: "2026-02-03" });
			attach(one.id, 1);
			attach(three.id, 3);

			const counts = Object.fromEntries(
				service
					.list("budget")
					.transactions.map((row) => [row.id, row.attachmentCount]),
			);
			expect(counts).toEqual({ [none.id]: 0, [one.id]: 1, [three.id]: 3 });
			expect(service.getById("budget", three.id).attachmentCount).toBe(3);
		});

		it("loads every count in one extra query, not one per row", () => {
			for (let n = 0; n < 10; n++) attach(create().id, 1 + (n % 2));
			const prepare = vi.spyOn(db.$client, "prepare");
			service.list("budget");
			const countQueries = prepare.mock.calls.filter(([text]) =>
				/from "transaction_attachment".*group by/s.test(String(text)),
			);
			prepare.mockRestore();
			expect(countQueries).toHaveLength(1);
		});

		it("combines the filter with the Tag filter, and drops a row once its last Attachment is gone", () => {
			const tags = new TagService(db);
			const work = tags.create("budget", { name: "Work", color: "teal" });
			const taggedWith = create({ tagIds: [work.id], date: "2026-02-01" });
			const taggedWithout = create({ tagIds: [work.id], date: "2026-02-02" });
			const plainWith = create({ date: "2026-02-03" });
			create({ date: "2026-02-04" });
			attach(taggedWith.id, 2);
			attach(plainWith.id, 1);

			const ids = (filter: TransactionListFilter) =>
				service.list("budget", filter).transactions.map((row) => row.id);
			expect(ids({ hasAttachments: true })).toEqual([
				plainWith.id,
				taggedWith.id,
			]);
			expect(ids({ hasAttachments: true, tagIds: [work.id] })).toEqual([
				taggedWith.id,
			]);
			expect(ids({ tagIds: [work.id] })).toEqual([
				taggedWithout.id,
				taggedWith.id,
			]);

			db.delete(transactionAttachment)
				.where(eq(transactionAttachment.transactionId, taggedWith.id))
				.run();
			expect(ids({ hasAttachments: true, tagIds: [work.id] })).toEqual([]);
			expect(ids({ hasAttachments: false })).toHaveLength(3);
		});

		it("scopes counts to the budget", () => {
			const row = create();
			attach(row.id, 1);
			expect(service.list("other").transactions).toEqual([]);
		});
	});
});
