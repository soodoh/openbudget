import { Database } from "bun:sqlite";
import { eq, inArray, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	budget,
	category,
	categoryGroup,
	transaction,
	user,
} from "@/db/schema";
import type {
	CreateTransactionInput,
	TransactionListFilter,
} from "@/lib/contracts/ledger";
import { AccountService } from "@/lib/services/account-service";
import { PayeeService } from "@/lib/services/payee-service";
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
			type: "tracking",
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
			for (const action of [
				{ action: "delete" },
				{ action: "set_cleared", cleared: true },
				{ action: "set_approved", approved: false },
				{ action: "set_category", categoryId: "fuel" },
				{ action: "set_flag", flagColor: "red" },
			] as const) {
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

	it("learns a payee category on regular creates only and does not overwrite it", () => {
		const saved = create({ payeeName: " Store ", categoryId: "cat-budget" });
		expect(payees.getById("budget", saved.payeeId as string)).toMatchObject({
			name: "Store",
			autoCategoryId: "cat-budget",
		});
		expect(create({ payeeName: "STORE", categoryId: "fuel" }).payeeId).toBe(
			saved.payeeId,
		);
		expect(
			payees.getById("budget", saved.payeeId as string).autoCategoryId,
		).toBe("cat-budget");
		create({
			payeeName: "Transfer",
			transferAccountId: tracking,
			categoryId: "fuel",
		});
		create({
			payeeName: "Split",
			splits: [{ categoryId: "fuel", amount: -300 }],
		});
		expect(payees.list("budget", "transfer")[0].autoCategoryId).toBeNull();
		expect(payees.list("budget", "split")[0].autoCategoryId).toBeNull();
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
			approved: true,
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
		expect(
			service.update("budget", source.id, {
				memo: "Updated",
				flagColor: "red",
			}),
		).toMatchObject({ memo: "Updated", flagColor: "red", reconciled: true });
	});

	it("applies all bulk actions atomically and deduplicates selected transfer pairs", () => {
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
				action: "set_flag",
				flagColor: "red",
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
				action: "set_approved",
				approved: false,
				transactionIds: [...ids, open.id],
			}),
		).toEqual({ ok: true, count: 2 });
		service.bulkAction("budget", {
			action: "set_cleared",
			cleared: false,
			transactionIds: [open.id],
		});
		service.bulkAction("budget", {
			action: "set_flag",
			flagColor: "green",
			transactionIds: ids,
		});
		const transfer = create({ transferAccountId: tracking });
		const otherLeg = transfer.transferTransactionId as string;
		service.bulkAction("budget", {
			action: "set_category",
			categoryId: "fuel",
			transactionIds: [open.id, otherLeg],
		});
		expect(service.getById("budget", open.id)).toMatchObject({
			approved: false,
			cleared: false,
			flagColor: "green",
			categoryId: "fuel",
		});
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
			create({ transferAccountId: tracking }),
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
				action: "set_approved",
				approved: false,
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
			approved: false,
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
				approved: true,
				cleared: true,
				reconciled: true,
			}),
		).toEqual([first.id]);
		expect(
			list({
				endDate: cutoff,
				approved: false,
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
});
