import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	investmentHolding,
	payee,
	transaction,
	user,
} from "@/db/schema";
import {
	accountInvestmentSettingsRefusal,
	DEFAULT_CASH_SETTLEMENT_BALANCE,
	DEFAULT_INVESTMENT_VALUATION_MODE,
	INVESTMENT_ACCOUNT_TYPES,
} from "@/lib/contracts/common";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { AccountService } from "@/lib/services/account-service";
import { ExportService } from "@/lib/services/export-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { createTestDb } from "../test-utils";

describe("AccountService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: AccountService;

	beforeEach(() => {
		db = createTestDb();
		service = new AccountService(db);
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(budget)
			.values(
				["budget", "other"].map((id) => ({ id, name: id, createdBy: "owner" })),
			)
			.run();
	});

	it("aggregates cleared and uncleared balances per account, including empty accounts", () => {
		const checking = service.create("budget", {
			name: " Checking ",
			type: "checking",
			openingBalance: 2000,
			openingDate: "2025-01-01",
		});
		const saving = service.create("budget", {
			name: "Saving",
			type: "savings",
		});
		const other = service.create("other", {
			name: "Cash",
			type: "cash",
			openingBalance: 500,
		});
		db.insert(transaction)
			.values({
				id: "expense",
				accountId: checking.id,
				amount: -250,
				date: "2025-01-02",
			})
			.run();
		expect(service.list("budget")).toEqual([
			{
				...checking,
				name: "Checking",
				workingBalance: 1750,
				clearedBalance: 2000,
				unclearedBalance: -250,
			},
			{ ...saving, workingBalance: 0, clearedBalance: 0, unclearedBalance: 0 },
		]);
		expect(service.list("other")).toEqual([other]);
	});

	it("records the day an account closed, in the Budget's timezone, and clears it on reopening", () => {
		db.update(budget)
			.set({ timezone: "America/Los_Angeles" })
			.where(eq(budget.id, "budget"))
			.run();
		// Still April 19 in the Budget's timezone, though April 20 in UTC.
		let now = new Date("2026-04-20T03:00:00Z");
		const accounts = new AccountService(db, undefined, undefined, () => now);
		const { id, closedDate } = accounts.create("budget", {
			name: "Old Savings",
			type: "savings",
		});
		expect(closedDate).toBeNull();

		expect(accounts.update("budget", id, { closed: true }).closedDate).toBe(
			"2026-04-19",
		);

		now = new Date("2026-06-15T19:00:00Z");
		for (const edit of [{ name: "Older Savings" }, { closed: true }])
			expect(accounts.update("budget", id, edit).closedDate).toBe("2026-04-19");

		expect(
			accounts.update("budget", id, { closed: false }).closedDate,
		).toBeNull();
		expect(accounts.update("budget", id, { closed: true }).closedDate).toBe(
			"2026-06-15",
		);
	});

	it.each([
		["working", [true, false], [Number.MAX_SAFE_INTEGER, 1]],
		["cleared", [true, true, false], [Number.MAX_SAFE_INTEGER, 1, -1]],
		["uncleared", [false, false, true], [-Number.MAX_SAFE_INTEGER, -1, 1]],
	] as const)(
		"rejects unsafe %s balances in both list and detail summaries",
		(_, cleared, amounts) => {
			const { id: accountId } = service.create("budget", {
				name: "Cash",
				type: "cash",
			});
			for (const [index, amount] of amounts.entries()) {
				db.insert(transaction)
					.values({
						id: `entry-${index}`,
						accountId,
						amount,
						cleared: cleared[index],
						date: "2025-01-01",
					})
					.run();
				if (index === 0)
					expect(service.getById("budget", accountId).workingBalance).toBe(
						amount,
					);
			}
			const unsafe = expect.objectContaining({
				status: 400,
				message: "Account balance exceeds safe integer range",
			});
			expect(() => service.list("budget")).toThrow(unsafe);
			expect(() => service.getById("budget", accountId)).toThrow(unsafe);
		},
	);

	it("creates one payment group per budget and links on-budget credit cards", () => {
		const a = service.create("budget", {
			name: "Visa",
			type: "credit_card",
			openingBalance: -400,
		});
		const b = service.create("budget", {
			name: "Mastercard",
			type: "credit_card",
		});
		const off = service.create("budget", {
			name: "Off budget",
			type: "credit_card",
			onBudget: false,
		});
		const tracking = service.create("budget", {
			name: "Tracking",
			type: "other_asset",
		});
		const groups = db.select().from(categoryGroup).all();
		expect(groups).toMatchObject([
			{ name: "Credit Card Payments", budgetId: "budget" },
		]);
		expect(db.select().from(category).all()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: a.linkedCategoryId,
					name: "Visa",
					linkedAccountId: a.id,
					groupId: groups[0].id,
				}),
				expect.objectContaining({
					id: b.linkedCategoryId,
					name: "Mastercard",
					linkedAccountId: b.id,
					groupId: groups[0].id,
				}),
			]),
		);
		expect(a).toMatchObject({ onBudget: true, workingBalance: -400 });
		expect(off.linkedCategoryId).toBeNull();
		expect(tracking).toMatchObject({ onBudget: false, linkedCategoryId: null });
	});

	it("creates or unlinks payment categories when empty accounts change classification", () => {
		const { id } = service.create("budget", {
			name: "Checking",
			type: "checking",
		});
		const card = service.update("budget", id, {
			type: "credit_card",
			name: "Visa",
		});
		const groups = db.select().from(categoryGroup).all();
		expect(groups).toMatchObject([
			{ budgetId: "budget", name: "Credit Card Payments" },
		]);
		expect(db.select().from(category).all()).toMatchObject([
			{
				id: card.linkedCategoryId,
				groupId: groups[0].id,
				linkedAccountId: id,
				name: "Visa",
			},
		]);
		expect(
			service.update("budget", id, { type: "credit_card", onBudget: true })
				.linkedCategoryId,
		).toBe(card.linkedCategoryId);
		expect(
			service.update("budget", id, { onBudget: false }).linkedCategoryId,
		).toBeNull();
		expect(db.select().from(category).all()).toMatchObject([
			{ id: card.linkedCategoryId, linkedAccountId: null },
		]);
		const backOnBudget = service.update("budget", id, { onBudget: true });
		expect(backOnBudget.linkedCategoryId).toEqual(expect.any(String));
		expect(db.select().from(categoryGroup).all()).toEqual(groups);
		expect(
			service.update("budget", id, { type: "checking" }).linkedCategoryId,
		).toBeNull();
		expect(db.select().from(category).all()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: backOnBudget.linkedCategoryId,
					linkedAccountId: null,
				}),
			]),
		);
	});

	it("rolls back classification and payment group changes when linking or unlinking fails", () => {
		const account = service.create("budget", {
			name: "Checking",
			type: "checking",
		});
		db.run(sql`create trigger reject_link before insert on category
			begin select raise(abort, 'rejected link'); end`);
		expect(() =>
			service.update("budget", account.id, { type: "credit_card" }),
		).toThrow("rejected link");
		expect(service.getById("budget", account.id)).toEqual(account);
		expect(db.select().from(categoryGroup).all()).toEqual([]);
		db.run(sql`drop trigger reject_link`);
		const card = service.update("budget", account.id, { type: "credit_card" });
		db.run(sql`create trigger reject_unlink before update of linked_account_id on category
			begin select raise(abort, 'rejected unlink'); end`);
		expect(() =>
			service.update("budget", account.id, { onBudget: false }),
		).toThrow("rejected unlink");
		expect(service.getById("budget", account.id)).toEqual(card);
	});

	it("rejects type and on-budget changes for accounts with transaction history", () => {
		const card = service.create("budget", {
			name: "Visa",
			type: "credit_card",
			openingBalance: -100,
		});
		for (const patch of [{ type: "cash" }, { onBudget: false }] as const) {
			expect(() =>
				service.update("budget", card.id, { ...patch, name: "Changed" }),
			).toThrow(expect.objectContaining({ status: 409 }));
			expect(service.getById("budget", card.id)).toEqual(card);
		}
		expect(
			service.update("budget", card.id, {
				name: "Renamed",
				type: "credit_card",
				onBudget: true,
			}),
		).toMatchObject({
			name: "Renamed",
			linkedCategoryId: card.linkedCategoryId,
		});
	});

	it("records only nonzero openings with the budget's shared Starting Balance payee", () => {
		const first = service.create("budget", {
			name: "Cash",
			type: "cash",
			openingBalance: 100,
			openingDate: "2024-02-29",
		});
		const today = new Date().toISOString().slice(0, 10);
		const second = service.create("budget", {
			name: "Checking",
			type: "checking",
			openingBalance: -25,
		});
		service.create("budget", {
			name: "Empty",
			type: "cash",
			openingBalance: 0,
		});
		const payees = db.select().from(payee).all();
		expect(payees).toMatchObject([
			{ budgetId: "budget", name: "Starting Balance" },
		]);
		const opening = {
			payeeId: payees[0].id,
			cleared: true,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			categoryId: null,
			entryKind: "opening",
		};
		expect(db.select().from(transaction).all()).toMatchObject([
			{ ...opening, accountId: first.id, amount: 100, date: "2024-02-29" },
			{ ...opening, accountId: second.id, amount: -25, date: today },
		]);
	});

	it("validates account input and rolls back an unsuccessful opening", () => {
		const input = {
			name: "Card",
			type: "credit_card",
			openingBalance: 100,
		} as const;
		for (const invalid of [
			{ name: " " },
			{ type: "invalid" },
			{ openingBalance: 1.2 },
			{ openingDate: "2025-02-29" },
		]) {
			expect(() =>
				service.create("budget", { ...input, ...invalid } as typeof input),
			).toThrow(expect.objectContaining({ status: 400 }));
		}
		db.run(
			sql`create trigger reject_opening before insert on "transaction" begin select raise(abort, 'rejected opening'); end`,
		);
		expect(() => service.create("budget", input)).toThrow();
		expect(service.list("budget")).toEqual([]);
		expect(db.select().from(categoryGroup).all()).toEqual([]);
		expect(db.select().from(payee).all()).toEqual([]);
	});

	it("scopes writes, updates allowed fields, and requires closing accounts with any history", () => {
		const existing = service.create("budget", {
			name: "Checking",
			type: "checking",
		});
		const empty = service.create("budget", {
			name: "Empty card",
			type: "credit_card",
		});
		expect(() =>
			service.update("other", existing.id, { name: "Wrong" }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.delete("other", empty.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		db.insert(transaction)
			.values({
				id: "zero",
				accountId: existing.id,
				amount: 0,
				date: "2025-01-01",
				reviewStatus: "needs_review",
			})
			.run();
		expect(
			service.update("budget", existing.id, {
				name: " Closed ",
				closed: true,
				sortOrder: 9,
			}),
		).toMatchObject({ name: "Closed", closed: true, sortOrder: 9 });
		expect(() => service.delete("budget", existing.id)).toThrow(
			expect.objectContaining({
				status: 409,
				message: "Close accounts with transaction history instead of deleting",
			}),
		);
		service.delete("budget", empty.id);
		expect(
			db
				.select()
				.from(financialAccount)
				.where(eq(financialAccount.id, empty.id))
				.get(),
		).toBeUndefined();
		expect(
			db
				.select()
				.from(category)
				.where(eq(category.linkedAccountId, empty.id))
				.get(),
		).toBeUndefined();
	});

	it("auto-creates linked Credit Card Payment Categories under a cc_payment group in Zero-Based Mode and reuses renamed cc_payment groups", () => {
		const first = service.create("budget", {
			name: "Sapphire",
			type: "credit_card",
		});
		const groups = db
			.select()
			.from(categoryGroup)
			.where(eq(categoryGroup.budgetId, "budget"))
			.all();
		expect(groups).toMatchObject([
			{
				budgetId: "budget",
				name: "Credit Card Payments",
				kind: "cc_payment",
			},
		]);
		expect(first.linkedCategoryId).toEqual(expect.any(String));

		db.update(categoryGroup)
			.set({ name: "Cards" })
			.where(eq(categoryGroup.id, groups[0].id))
			.run();

		const checking = service.create("budget", {
			name: "Checking",
			type: "checking",
		});
		const reclassified = service.update("budget", checking.id, {
			name: "Amex",
			type: "credit_card",
			onBudget: true,
		});
		expect(reclassified.linkedCategoryId).toEqual(expect.any(String));
		const afterGroups = db
			.select()
			.from(categoryGroup)
			.where(eq(categoryGroup.budgetId, "budget"))
			.all();
		expect(afterGroups).toHaveLength(1);
		expect(afterGroups[0]).toMatchObject({
			id: groups[0].id,
			name: "Cards",
			kind: "cc_payment",
		});
		expect(
			db
				.select()
				.from(category)
				.where(eq(category.groupId, groups[0].id))
				.all(),
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: first.linkedCategoryId,
					linkedAccountId: first.id,
				}),
				expect.objectContaining({
					id: reclassified.linkedCategoryId,
					linkedAccountId: reclassified.id,
				}),
			]),
		);
	});

	it("creates no Credit Card Payment Category or cc_payment group in Forecast Mode on creation or reclassification", () => {
		db.insert(budget)
			.values({
				id: "forecast",
				name: "Forecast Budget",
				mode: "forecast",
				createdBy: "owner",
			})
			.run();

		const card = service.create("forecast", {
			name: "Forecast Visa",
			type: "credit_card",
			openingBalance: -25000,
		});
		expect(card).toMatchObject({
			type: "credit_card",
			onBudget: true,
			linkedCategoryId: null,
		});

		const checking = service.create("forecast", {
			name: "Checking",
			type: "checking",
		});
		const reclassifiedFromChecking = service.update("forecast", checking.id, {
			name: "Forecast Amex",
			type: "credit_card",
			onBudget: true,
		});
		expect(reclassifiedFromChecking).toMatchObject({
			type: "credit_card",
			onBudget: true,
			linkedCategoryId: null,
		});

		const offBudgetCard = service.create("forecast", {
			name: "Off-Budget Card",
			type: "credit_card",
			onBudget: false,
		});
		const movedOnBudget = service.update("forecast", offBudgetCard.id, {
			onBudget: true,
		});
		expect(movedOnBudget).toMatchObject({
			type: "credit_card",
			onBudget: true,
			linkedCategoryId: null,
		});

		expect(
			db
				.select()
				.from(categoryGroup)
				.where(eq(categoryGroup.budgetId, "forecast"))
				.all(),
		).toEqual([]);
		expect(db.select().from(category).all()).toEqual([]);
	});

	it("supports all typed Tracking Account subtypes, forces them off-budget, and stores normalized notes", () => {
		const subtypes = [
			"real_estate",
			"vehicle",
			"valuable",
			"other_asset",
			"other_liability",
		] as const;

		for (const subtype of subtypes) {
			const created = service.create("budget", {
				name: `Account ${subtype}`,
				type: subtype,
				notes: `  Notes for ${subtype}  `,
			});
			expect(created).toMatchObject({
				type: subtype,
				onBudget: false,
				notes: `Notes for ${subtype}`,
				linkedCategoryId: null,
			});
			expect(() =>
				service.create("budget", {
					name: `Invalid ${subtype}`,
					type: subtype,
					onBudget: true,
				}),
			).toThrow(
				expect.objectContaining({
					status: 422,
					message: "Tracking accounts must be off-budget",
				}),
			);
		}

		expect(() =>
			service.create("budget", {
				name: "Legacy Tracking",
				type: "tracking" as never,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));

		const blankNotes = service.create("budget", {
			name: "Checking Notes",
			type: "checking",
			notes: "   ",
		});
		expect(blankNotes.notes).toBeNull();
	});

	it("allows switching between Tracking Account subtypes and editing notes anytime, even with transaction history, while blocking onBudget: true or budget-account conversion", () => {
		const home = service.create("budget", {
			name: "Primary Residence",
			type: "real_estate",
			openingBalance: 45000000,
			notes: "123 Maple Ave",
		});

		const switched = service.update("budget", home.id, {
			type: "other_asset",
			notes: "Updated appraisal 2026",
		});
		expect(switched).toMatchObject({
			id: home.id,
			type: "other_asset",
			onBudget: false,
			notes: "Updated appraisal 2026",
			workingBalance: 45000000,
		});

		const liability = service.update("budget", home.id, {
			type: "other_liability",
			notes: "   ",
		});
		expect(liability).toMatchObject({
			type: "other_liability",
			onBudget: false,
			notes: null,
		});

		expect(() => service.update("budget", home.id, { onBudget: true })).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		expect(() =>
			service.update("budget", home.id, { type: "vehicle", onBudget: true }),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			service.update("budget", home.id, { type: "checking" }),
		).toThrow(expect.objectContaining({ status: 409 }));
		expect(() =>
			service.update("budget", home.id, { type: "checking", onBudget: true }),
		).toThrow(expect.objectContaining({ status: 409 }));

		// Closed Tracking Accounts can still change subtype and notes
		const closed = service.update("budget", home.id, { closed: true });
		expect(closed.closed).toBe(true);
		const closedUpdated = service.update("budget", home.id, {
			type: "valuable",
			notes: "Sold in 2026",
		});
		expect(closedUpdated).toMatchObject({
			type: "valuable",
			closed: true,
			notes: "Sold in 2026",
		});
	});

	it("enforces Owner/Editor write permissions and keeps Viewer strictly read-only", () => {
		const editorCreated = service.create(
			"budget",
			{
				name: "Family Car",
				type: "vehicle",
				openingBalance: 1800000,
				notes: "2023 Civic",
			},
			"editor",
		);
		expect(editorCreated).toMatchObject({
			type: "vehicle",
			onBudget: false,
			notes: "2023 Civic",
		});

		const editorUpdated = service.update(
			"budget",
			editorCreated.id,
			{ type: "other_asset", notes: "Blue Book updated" },
			"editor",
		);
		expect(editorUpdated).toMatchObject({
			type: "other_asset",
			notes: "Blue Book updated",
		});

		expect(() =>
			service.create(
				"budget",
				{ name: "Viewer Asset", type: "valuable" },
				"viewer",
			),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.update(
				"budget",
				editorCreated.id,
				{ type: "vehicle", notes: "Viewer edit" },
				"viewer",
			),
		).toThrow(expect.objectContaining({ status: 403 }));

		const emptyAccount = service.create(
			"budget",
			{ name: "Empty Valuable", type: "valuable" },
			"owner",
		);
		expect(() => service.delete("budget", emptyAccount.id, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);

		service.delete("budget", emptyAccount.id, "editor");
		expect(
			service.list("budget").some((acc) => acc.id === emptyAccount.id),
		).toBe(false);
	});

	it("enforces off-budget rules, subtype switching, holding-deletion guard, and live valuation for all 7 Investment Account subtypes", async () => {
		for (const subtype of INVESTMENT_ACCOUNT_TYPES) {
			expect(() =>
				service.create(
					"budget",
					{ name: `Bad ${subtype}`, type: subtype, onBudget: true },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 422 }));

			const created = service.create(
				"budget",
				{ name: `Acc ${subtype}`, type: subtype },
				"editor",
			);
			expect(created).toMatchObject({
				type: subtype,
				onBudget: false,
				valuationMode: "holdings",
				cashSettlementBalance: 0,
			});
		}

		const crypto = service.create(
			"budget",
			{
				name: "Crypto Vault",
				type: "inv_crypto",
				openingBalance: 50_000, // $500.00 ledger
				cashSettlementBalance: 2_500, // $25.00 cash settlement
			},
			"editor",
		);
		db.insert(investmentHolding)
			.values({
				id: "h-btc",
				accountId: crypto.id,
				symbol: "BTC",
				name: "Bitcoin",
				assetClass: "crypto",
				quantity: "0.12345678",
				averageCostBasis: 6_000_000,
				quoteCurrency: "USD",
				pricingSource: "manual",
				manualPrice: 8_000_000,
			})
			.run();

		// Holdings mode reports live holdings + cashSettlementBalance as working/cleared, uncleared=0
		expect(service.getById("budget", crypto.id)).toMatchObject({
			workingBalance: 990_154,
			clearedBalance: 990_154,
			unclearedBalance: 0,
			valuationMode: "holdings",
			cashSettlementBalance: 2_500,
		});

		// Reject switching Investment Account to on-budget (422)
		expect(() =>
			service.update("budget", crypto.id, { onBudget: true }, "editor"),
		).toThrow(expect.objectContaining({ status: 422 }));

		// Allow switching among the 7 investment subtypes even with transactions and holdings
		const switched = service.update(
			"budget",
			crypto.id,
			{ type: "inv_brokerage" },
			"editor",
		);
		expect(switched).toMatchObject({
			type: "inv_brokerage",
			onBudget: false,
			workingBalance: 990_154,
		});

		// Require closing instead of deleting when holdings exist (409)
		const holdingsOnlyAccount = service.create(
			"budget",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		db.insert(investmentHolding)
			.values({
				id: "h-vti",
				accountId: holdingsOnlyAccount.id,
				symbol: "VTI",
				name: "Vanguard Total Stock",
				assetClass: "us_equity",
				quantity: "10",
				averageCostBasis: 20_000,
				quoteCurrency: "USD",
				pricingSource: "manual",
				manualPrice: 25_000,
			})
			.run();
		expect(() =>
			service.delete("budget", holdingsOnlyAccount.id, "editor"),
		).toThrow(expect.objectContaining({ status: 409 }));

		// Toggling to balance_only via InvestmentService reports ledger balance ($500.00) while keeping holdings intact
		const investments = new InvestmentService(db);
		await investments.updateAccountSettings(
			"budget",
			crypto.id,
			{ valuationMode: "balance_only" },
			"editor",
		);
		const balanceOnly = service.getById("budget", crypto.id);
		expect(balanceOnly).toMatchObject({
			valuationMode: "balance_only",
			workingBalance: 50_000,
			clearedBalance: 50_000,
			unclearedBalance: 0,
			cashSettlementBalance: 2_500,
		});
		expect(
			db
				.select()
				.from(investmentHolding)
				.where(eq(investmentHolding.accountId, crypto.id))
				.all(),
		).toHaveLength(1);
	});

	it("enforces investment settings invariants when changing an Investment Account to a non-investment type so backups stay restorable", async () => {
		const investments = new InvestmentService(db);
		const brokerage = service.create(
			"budget",
			{
				name: "Empty Brokerage",
				type: "inv_brokerage",
				valuationMode: "balance_only",
				cashSettlementBalance: 2_500,
			},
			"editor",
		);

		// Non-zero cash settlement balance blocks switching away from Investment Account
		expect(() =>
			service.update("budget", brokerage.id, { type: "other_asset" }, "editor"),
		).toThrow(expect.objectContaining({ status: 409 }));
		expect(() =>
			service.update(
				"budget",
				brokerage.id,
				{ type: "checking", onBudget: true },
				"editor",
			),
		).toThrow(expect.objectContaining({ status: 409 }));

		// After clearing cashSettlementBalance, switching away resets valuationMode to default
		await investments.updateAccountSettings(
			"budget",
			brokerage.id,
			{ cashSettlementBalance: 0 },
			"editor",
		);
		const convertedTracking = service.update(
			"budget",
			brokerage.id,
			{ type: "other_asset" },
			"editor",
		);
		expect(convertedTracking).toMatchObject({
			type: "other_asset",
			onBudget: false,
			valuationMode: DEFAULT_INVESTMENT_VALUATION_MODE,
			cashSettlementBalance: DEFAULT_CASH_SETTLEMENT_BALANCE,
		});
		const trackingRow = db
			.select()
			.from(financialAccount)
			.where(eq(financialAccount.id, brokerage.id))
			.get();
		expect(trackingRow).toMatchObject({
			type: "other_asset",
			valuationMode: DEFAULT_INVESTMENT_VALUATION_MODE,
			cashSettlementBalance: DEFAULT_CASH_SETTLEMENT_BALANCE,
		});
		expect(
			accountInvestmentSettingsRefusal(convertedTracking.type, {
				valuationMode: convertedTracking.valuationMode,
				cashSettlementBalance: convertedTracking.cashSettlementBalance,
			}),
		).toBeNull();

		// Same reset applies when switching an empty Investment Account to a Budget Account
		const crypto = service.create(
			"budget",
			{
				name: "Empty Crypto",
				type: "inv_crypto",
				valuationMode: "balance_only",
			},
			"editor",
		);
		const convertedChecking = service.update(
			"budget",
			crypto.id,
			{ type: "checking", onBudget: true },
			"editor",
		);
		expect(convertedChecking).toMatchObject({
			type: "checking",
			onBudget: true,
			valuationMode: DEFAULT_INVESTMENT_VALUATION_MODE,
			cashSettlementBalance: DEFAULT_CASH_SETTLEMENT_BALANCE,
		});

		// Exported v7 backup passes Migration Import validation cleanly
		const backupJson = JSON.stringify(
			new ExportService(db).exportBackup("budget", "owner"),
		);
		const preview = await new MigrationImportService(db).preview({
			source: "openbudget_json",
			contents: backupJson,
		});
		expect(preview.errors).toEqual([]);
		expect(preview.canCommit).toBe(true);
	});

	it("refuses deleting an Account referenced by any Transaction Rule in criteria or Convert to Transfer while allowing close and unreferenced delete", () => {
		const reserveIs = service.create("budget", {
			name: "Reserve",
			type: "savings",
		});
		const vaultIsNot = service.create("budget", {
			name: "Vault",
			type: "savings",
		});
		const savingsTarget = service.create("budget", {
			name: "Savings",
			type: "savings",
		});
		const cashClosed = service.create("budget", {
			name: "Petty Cash",
			type: "cash",
		});
		const unreferenced = service.create("budget", {
			name: "Scratch Account",
			type: "checking",
		});
		const foreignAccount = service.create("other", {
			name: "Foreign Account",
			type: "checking",
		});
		const rules = new TransactionRuleService(db);

		const isCriterionRule = rules.create(
			"budget",
			{
				name: "Reserve match",
				conditions: [
					{
						field: "account",
						operator: "is",
						accountIds: [reserveIs.id],
					},
				],
				actions: { setHidden: true },
			},
			"owner",
		);
		const isNotDisabledRule = rules.create(
			"budget",
			{
				name: "Exclude Vault",
				enabled: false,
				conditions: [
					{
						field: "account",
						enabled: false,
						operator: "is_not",
						accountIds: [vaultIsNot.id],
					},
				],
				actions: { setHidden: true },
			},
			"owner",
		);
		const transferRule = rules.create(
			"budget",
			{
				name: "Sweep to Savings",
				conditions: [{ field: "memo", operator: "contains", value: "SWEEP" }],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: savingsTarget.id,
					},
				},
			},
			"owner",
		);
		const cashRule = rules.create(
			"budget",
			{
				name: "Petty Cash transfer",
				conditions: [{ field: "memo", operator: "contains", value: "PETTY" }],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: cashClosed.id,
					},
				},
			},
			"owner",
		);
		rules.create(
			"other",
			{
				name: "Foreign rule",
				conditions: [
					{
						field: "account",
						operator: "is",
						accountIds: [foreignAccount.id],
					},
				],
				actions: { setHidden: true },
			},
			"owner",
		);

		for (const guarded of [reserveIs, vaultIsNot, savingsTarget, cashClosed]) {
			expect(() => service.delete("budget", guarded.id, "owner")).toThrow(
				expect.objectContaining({
					status: 409,
					message:
						"Remove this account from Transaction Rules before deleting it",
				}),
			);
		}

		// Closing a rule-referenced account remains allowed and leaves rules untouched.
		expect(
			service.update("budget", cashClosed.id, { closed: true }, "owner").closed,
		).toBe(true);

		// Unreferenced account with no transactions or scheduled transfers still deletes normally.
		service.delete("budget", unreferenced.id, "owner");

		expect(service.list("budget").map(({ id }) => id)).toEqual([
			reserveIs.id,
			vaultIsNot.id,
			savingsTarget.id,
			cashClosed.id,
		]);
		expect(rules.list("budget")).toEqual([
			isCriterionRule,
			isNotDisabledRule,
			transferRule,
			cashRule,
		]);
	});
});
