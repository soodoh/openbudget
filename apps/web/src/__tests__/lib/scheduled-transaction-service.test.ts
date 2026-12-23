import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { CreateScheduledInput } from "@/lib/contracts/planning";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { ExportService } from "@/lib/services/export-service";
import { PayeeService } from "@/lib/services/payee-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const base: CreateScheduledInput = {
	accountId: "checking",
	categoryId: "rent",
	payeeId: "landlord",
	frequency: "monthly",
	nextDate: "2024-01-31",
	amount: -1500,
	memo: "Rent payment",
};

describe("ScheduledTransactionService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: ScheduledTransactionService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({
				id: "u",
				name: "User",
				email: "u@example.com",
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values([
				{ id: "budget", name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: "budget",
					name: "Checking",
					type: "checking",
				},
				{ id: "savings", budgetId: "budget", name: "Savings", type: "savings" },
				{ id: "cash", budgetId: "budget", name: "Wallet Cash", type: "cash" },
				{
					id: "brokerage",
					budgetId: "budget",
					name: "Brokerage",
					type: "other_asset",
					onBudget: false,
				},
				{
					id: "retirement",
					budgetId: "budget",
					name: "Retirement",
					type: "other_asset",
					onBudget: false,
				},
				{
					id: "other-account",
					budgetId: "other",
					name: "Other Checking",
					type: "checking",
				},
			])
			.run();
		db.insert(schema.payee)
			.values([
				{ id: "landlord", budgetId: "budget", name: "Landlord" },
				{ id: "other-payee", budgetId: "other", name: "Other Payee" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "group", budgetId: "budget", name: "Group" },
				{ id: "other-group", budgetId: "other", name: "Other group" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "rent", groupId: "group", name: "Rent" },
				{
					id: "other-category",
					groupId: "other-group",
					name: "Other Category",
				},
			])
			.run();
		service = new ScheduledTransactionService(db);
	});

	it("catches up every due occurrence through today in the Budget timezone", () => {
		db.update(schema.budget)
			.set({ timezone: "America/New_York" })
			.where(eq(schema.budget.id, "budget"))
			.run();
		const schedule = service.create("budget", base);
		const ledger = new TransactionService(db);

		// It is still March 30 in New York, even though UTC is on March 31.
		service.catchUp("budget", new Date("2024-03-31T03:59:59Z"));
		expect(ledger.list("budget").transactions.map(({ date }) => date)).toEqual([
			"2024-02-29",
			"2024-01-31",
		]);
		expect(service.list("budget")[0].nextDate).toBe("2024-03-31");

		service.catchUp("budget", new Date("2024-03-31T04:00:00Z"));
		expect(ledger.list("budget").transactions).toMatchObject([
			{
				date: "2024-03-31",
				amount: -1500,
				scheduledTransactionId: schedule.id,
				reviewStatus: "needs_review",
				cleared: false,
			},
			{ date: "2024-02-29" },
			{ date: "2024-01-31" },
		]);
		expect(service.list("budget")[0].nextDate).toBe("2024-04-30");
	});

	it("ends completed schedules and leaves reminders, inactive schedules and closed accounts untouched", () => {
		const once = service.create("budget", {
			...base,
			accountId: "cash",
			frequency: "once",
		});
		const bounded = service.create("budget", {
			...base,
			endDate: "2024-02-29",
		});
		const closed = [
			service.create("budget", { ...base, accountId: "savings" }),
			service.create("budget", { ...base, transferAccountId: "savings" }),
			service.create("budget", {
				...base,
				categoryId: null,
				splits: [{ amount: -1500, transferAccountId: "savings" }],
			}),
		];
		const inactive = [
			service.create("budget", { ...base, autoPost: false }),
			service.create("budget", { ...base, status: "paused" }),
			service.create("budget", { ...base, status: "ended" }),
		];
		new AccountService(db).update("budget", "savings", { closed: true });

		service.catchUp("budget", new Date("2024-04-01T12:00:00Z"));

		const ledger = new TransactionService(db).list("budget", {
			reviewStatus: "needs_review",
		}).transactions;
		expect(
			ledger
				.filter((r) => r.scheduledTransactionId === bounded.id)
				.map((r) => r.date),
		).toEqual(["2024-02-29", "2024-01-31"]);
		expect(
			ledger.filter((r) => r.scheduledTransactionId === once.id),
		).toMatchObject([{ accountId: "cash", date: "2024-01-31", cleared: true }]);
		expect(ledger).toHaveLength(3);
		const schedules = service.list("budget");
		expect(schedules).toEqual(
			expect.arrayContaining([
				{ ...once, status: "ended" },
				{ ...bounded, nextDate: "2024-02-29", status: "ended" },
				...closed,
				...inactive,
			]),
		);

		// Reopening the destination catches up the same dates, not the next period.
		new AccountService(db).update("budget", "savings", { closed: false });
		service.catchUp("budget", new Date("2024-04-01T12:00:00Z"));
		expect(
			service.list("budget").find(({ id }) => id === closed[2].id)?.nextDate,
		).toBe("2024-04-30");
	});

	it("leaves a transfer with a deleted required Category due without blocking other schedules", () => {
		const transfer = service.create("budget", {
			...base,
			transferAccountId: "brokerage",
		});
		const ordinary = service.create("budget", { ...base, categoryId: null });
		new CategoryService(db).deleteCategory("budget", "rent");

		service.catchUp("budget", new Date("2024-01-31T12:00:00Z"));

		expect(
			new TransactionService(db).list("budget").transactions,
		).toMatchObject([
			{ scheduledTransactionId: ordinary.id, reviewStatus: "needs_review" },
		]);
		expect(service.list("budget")).toMatchObject([
			{ id: transfer.id, nextDate: "2024-01-31", status: "active" },
			{ id: ordinary.id, nextDate: "2024-02-29", status: "active" },
		]);
	});

	it("posts tagged transfers and split templates to the Review Queue without payee auto-categorization", () => {
		const tags = new TagService(db);
		const top = tags.create("budget", { name: "Monthly" });
		const line = tags.create("budget", { name: "Tax" });
		const payee = new PayeeService(db).create(
			"budget",
			{ name: "Tax agency", autoCategoryId: "rent" },
			"editor",
		);
		const transfer = service.create("budget", {
			...base,
			frequency: "once",
			transferAccountId: "cash",
			tagIds: [top.id],
		});
		const split = service.create("budget", {
			...base,
			frequency: "once",
			categoryId: null,
			tagIds: [top.id],
			splits: [
				{ amount: -1000, payeeId: payee.id, memo: "Tax", tagIds: [line.id] },
				{
					amount: -500,
					transferAccountId: "brokerage",
					categoryId: "rent",
					memo: "Savings",
					tagIds: [line.id],
				},
			],
		});
		const simple = service.create("budget", {
			...base,
			frequency: "once",
			payeeId: payee.id,
			categoryId: null,
		});

		service.catchUp("budget", new Date("2024-01-31T12:00:00Z"));

		const ledger = new TransactionService(db);
		const queue = ledger.list("budget", {
			reviewStatus: "needs_review",
		}).transactions;
		expect(queue).toHaveLength(5);
		const [cash] = queue.filter(({ accountId }) => accountId === "cash");
		const [brokerage] = queue.filter(
			({ accountId }) => accountId === "brokerage",
		);
		expect(cash).toMatchObject({
			scheduledTransactionId: null,
			amount: 1500,
			cleared: true,
			tags: transfer.tags,
		});
		expect(
			ledger.getById("budget", cash.transferTransactionId as string),
		).toMatchObject({
			scheduledTransactionId: transfer.id,
			amount: -1500,
			cleared: false,
			tags: transfer.tags,
			transferTransactionId: cash.id,
		});
		expect(brokerage).toMatchObject({
			scheduledTransactionId: null,
			amount: 500,
			cleared: false,
			memo: "Savings",
		});
		expect(
			ledger.getById("budget", brokerage.transferTransactionId as string),
		).toMatchObject({
			scheduledTransactionId: split.id,
			amount: -1500,
			cleared: false,
			tags: split.tags,
			splits: expect.arrayContaining([
				expect.objectContaining({
					amount: -1000,
					memo: "Tax",
					payeeId: payee.id,
					categoryId: null,
					tags: [expect.objectContaining({ id: line.id })],
				}),
				expect.objectContaining({
					amount: -500,
					memo: "Savings",
					categoryId: "rent",
					transferTransactionId: brokerage.id,
					tags: [expect.objectContaining({ id: line.id })],
				}),
			]),
		});
		expect(
			queue.find(
				({ scheduledTransactionId }) => scheduledTransactionId === simple.id,
			),
		).toMatchObject({
			payeeId: payee.id,
			categoryId: null,
		});
	});

	it("never reposts a recorded occurrence while its ledger entry still exists, even if re-dated and the schedule is edited", () => {
		const schedule = service.create("budget", base);
		const ledger = new TransactionService(db);
		service.catchUp("budget", new Date("2024-01-31T12:00:00Z"));
		const [first] = ledger.list("budget").transactions;
		service.catchUp("budget", new Date("2024-02-29T12:00:00Z"));
		const [second] = ledger.list("budget").transactions;
		ledger.update("budget", second.id, { date: "2024-03-02" });

		service.update("budget", schedule.id, {
			nextDate: "2024-02-29",
			expectedNextDate: "2024-03-31",
			amount: -2100,
		});
		service.catchUp("budget", new Date("2024-03-31T12:00:00Z"));

		expect(ledger.list("budget").transactions).toMatchObject([
			{
				date: "2024-03-29",
				amount: -2100,
				scheduledTransactionId: schedule.id,
			},
			{ id: second.id, date: "2024-03-02", amount: -1500 },
			{ id: first.id, date: "2024-01-31", amount: -1500 },
		]);
	});

	it("reposts an occurrence during catch-up once its posted ledger entry is deleted and nextDate returns to it", () => {
		const schedule = service.create("budget", base);
		const ledger = new TransactionService(db);
		service.catchUp("budget", new Date("2024-01-31T12:00:00Z"));
		const [first] = ledger.list("budget").transactions;
		service.catchUp("budget", new Date("2024-02-29T12:00:00Z"));
		const [second] = ledger.list("budget").transactions;
		ledger.delete("budget", second.id);

		service.update("budget", schedule.id, {
			nextDate: "2024-02-29",
			expectedNextDate: "2024-03-31",
			amount: -2100,
		});
		service.catchUp("budget", new Date("2024-03-31T12:00:00Z"));

		expect(ledger.list("budget").transactions).toMatchObject([
			{
				date: "2024-03-29",
				amount: -2100,
				scheduledTransactionId: schedule.id,
			},
			{
				date: "2024-02-29",
				amount: -2100,
				scheduledTransactionId: schedule.id,
			},
			{ id: first.id, date: "2024-01-31", amount: -1500 },
		]);
	});

	it("catch-up re-reads occurrence state each iteration, posting over a dead Link and an orphaned post but never over a Skip", () => {
		const schedule = service.create("budget", {
			...base,
			nextDate: "2026-01-01",
		});
		db.insert(schema.transaction)
			.values({
				id: "hidden-link",
				accountId: "checking",
				date: "2026-01-02",
				amount: -1500,
				isHidden: true,
			})
			.run();
		db.insert(schema.scheduledTransactionOccurrence)
			.values([
				{
					scheduledTransactionId: schedule.id,
					occurrenceDate: "2026-01-01",
					status: "linked",
					linkedTransactionId: "hidden-link",
				},
				{
					scheduledTransactionId: schedule.id,
					occurrenceDate: "2026-02-01",
					status: "skipped",
				},
				{
					scheduledTransactionId: schedule.id,
					occurrenceDate: "2026-03-01",
					status: "posted",
				},
			])
			.run();

		service.catchUp("budget", new Date("2026-03-05T12:00:00Z"));

		const posted = db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.scheduledTransactionId, schedule.id))
			.all();
		expect(posted.map(({ date }) => date).sort()).toEqual([
			"2026-01-01",
			"2026-03-01",
		]);
		expect(
			db
				.select({
					date: schema.scheduledTransactionOccurrence.occurrenceDate,
					status: schema.scheduledTransactionOccurrence.status,
					linkedTransactionId:
						schema.scheduledTransactionOccurrence.linkedTransactionId,
				})
				.from(schema.scheduledTransactionOccurrence)
				.orderBy(schema.scheduledTransactionOccurrence.occurrenceDate)
				.all(),
		).toEqual([
			{ date: "2026-01-01", status: "posted", linkedTransactionId: null },
			{ date: "2026-02-01", status: "skipped", linkedTransactionId: null },
			{ date: "2026-03-01", status: "posted", linkedTransactionId: null },
		]);
		expect(service.list("budget")[0].nextDate).toBe("2026-04-01");
	});

	it("catch-up neither posts nor overwrites a nextDate with a live Link, and advances past it", () => {
		const schedule = service.create("budget", {
			...base,
			nextDate: "2026-01-01",
		});
		db.insert(schema.transaction)
			.values({
				id: "live-link",
				accountId: "checking",
				date: "2026-01-02",
				amount: -1500,
			})
			.run();
		db.insert(schema.scheduledTransactionOccurrence)
			.values({
				scheduledTransactionId: schedule.id,
				occurrenceDate: "2026-01-01",
				status: "linked",
				linkedTransactionId: "live-link",
			})
			.run();

		service.catchUp("budget", new Date("2026-02-05T12:00:00Z"));

		expect(
			db
				.select({ date: schema.transaction.date })
				.from(schema.transaction)
				.where(eq(schema.transaction.scheduledTransactionId, schedule.id))
				.all(),
		).toEqual([{ date: "2026-02-01" }]);
		expect(
			db
				.select()
				.from(schema.scheduledTransactionOccurrence)
				.orderBy(schema.scheduledTransactionOccurrence.occurrenceDate)
				.all(),
		).toMatchObject([
			{
				occurrenceDate: "2026-01-01",
				status: "linked",
				linkedTransactionId: "live-link",
			},
			{
				occurrenceDate: "2026-02-01",
				status: "posted",
				linkedTransactionId: null,
			},
		]);
		expect(service.list("budget")[0].nextDate).toBe("2026-03-01");
	});

	it("worked example: stale, orphaned and skipped records each get their own answer from Enter Now and Skip", () => {
		const { id } = service.create("budget", {
			...base,
			nextDate: "2026-03-20",
		});
		db.insert(schema.transaction)
			.values({
				id: "stale-posted-row",
				accountId: "checking",
				date: "2026-04-15",
				amount: -1500,
				scheduledTransactionId: id,
			})
			.run();
		db.insert(schema.scheduledTransactionOccurrence)
			.values([
				{
					scheduledTransactionId: id,
					occurrenceDate: "2026-01-20",
					status: "skipped",
				},
				// Its ledger row was deleted.
				{
					scheduledTransactionId: id,
					occurrenceDate: "2026-02-20",
					status: "posted",
				},
				// Off the 20th cadence, on or after nextDate: stale.
				{
					scheduledTransactionId: id,
					occurrenceDate: "2026-04-15",
					status: "posted",
				},
				{
					scheduledTransactionId: id,
					occurrenceDate: "2026-05-15",
					status: "skipped",
				},
			])
			.run();
		const postedDates = () =>
			db
				.select({ date: schema.transaction.date })
				.from(schema.transaction)
				.where(eq(schema.transaction.scheduledTransactionId, id))
				.orderBy(schema.transaction.date)
				.all()
				.map(({ date }) => date);
		const records = () =>
			db
				.select({
					date: schema.scheduledTransactionOccurrence.occurrenceDate,
					status: schema.scheduledTransactionOccurrence.status,
				})
				.from(schema.scheduledTransactionOccurrence)
				.orderBy(schema.scheduledTransactionOccurrence.occurrenceDate)
				.all()
				.map(({ date, status }) => [date, status]);
		const before = records();

		expect(() => service.postOccurrence("budget", id, "2026-04-15")).toThrow(
			expect.objectContaining({
				status: 409,
				message: "Scheduled occurrence has already been posted",
			}),
		);
		expect(() => service.skipOccurrence("budget", id, "2026-05-15")).toThrow(
			expect.objectContaining({
				status: 409,
				message:
					"That date is not an occurrence of this schedule. Refresh and try again.",
			}),
		);
		expect(() => service.postOccurrence("budget", id, "2026-01-20")).toThrow(
			expect.objectContaining({
				status: 409,
				message: "Scheduled occurrence has been skipped",
			}),
		);
		expect(records()).toEqual(before);
		expect(postedDates()).toEqual(["2026-04-15"]);

		// The orphaned post is entered afresh, taking over its record.
		expect(service.postOccurrence("budget", id, "2026-02-20")).toMatchObject({
			nextDate: "2026-03-20",
			completed: false,
		});
		expect(service.list("budget")[0].nextDate).toBe("2026-03-20");
		expect(records()).toEqual(before);
		expect(postedDates()).toEqual(["2026-02-20", "2026-04-15"]);

		// Entering nextDate steps over 04-20, already resolved by a Skip.
		service.skipOccurrence("budget", id, "2026-04-20");
		expect(service.postOccurrence("budget", id, "2026-03-20")).toMatchObject({
			nextDate: "2026-05-20",
			completed: false,
		});
		expect(service.list("budget")[0].nextDate).toBe("2026-05-20");
		expect(postedDates()).toEqual(["2026-02-20", "2026-03-20", "2026-04-15"]);
	});

	it("enters an orphaned posted occurrence afresh but refuses one a live row still resolves", () => {
		const schedule = service.create("budget", base);
		const ledger = new TransactionService(db);
		service.catchUp("budget", new Date("2024-01-31T12:00:00Z"));
		const [first] = ledger.list("budget").transactions;

		expect(() =>
			service.postOccurrence("budget", schedule.id, "2024-01-31"),
		).toThrow("Scheduled occurrence has already been posted");
		expect(() =>
			service.skipOccurrence("budget", schedule.id, "2024-01-31"),
		).toThrow("Scheduled occurrence has already been posted");

		ledger.delete("budget", first.id);
		const result = service.postOccurrence("budget", schedule.id, "2024-01-31");

		expect(ledger.list("budget").transactions).toMatchObject([
			{
				id: result.transactionId,
				date: "2024-01-31",
				reviewStatus: "reviewed",
			},
		]);
	});

	it("validates and round-trips split templates on create and partial update", () => {
		const tag = new TagService(db).create("budget", { name: "Bills" });
		const splits = [
			{
				amount: -1000,
				categoryId: "rent",
				payeeId: "landlord",
				memo: "Rent",
				tagIds: [tag.id, tag.id],
			},
			{ amount: -500, categoryId: "rent", transferAccountId: "brokerage" },
		];
		const draft = { ...base, categoryId: null, splits };
		expect(() => service.create("budget", { ...draft, amount: -1 })).toThrow(
			/sum/,
		);
		expect(() =>
			service.create("budget", { ...draft, categoryId: "rent" }),
		).toThrow(/parent/i);
		expect(() =>
			service.create("budget", { ...draft, transferAccountId: "savings" }),
		).toThrow(/top-level transfer/);
		expect(() =>
			service.create("budget", {
				...draft,
				splits: [{ amount: -1500, transferAccountId: "checking" }],
			}),
		).toThrow(/distinct/);
		expect(() =>
			service.create("budget", {
				...draft,
				splits: [{ amount: -1500, transferAccountId: "other-account" }],
			}),
		).toThrow(/Account not found/);
		expect(() =>
			service.create("budget", {
				...draft,
				splits: [{ amount: -1500, tagIds: ["missing"] }],
			}),
		).toThrow(/Tag not found/);
		const schedule = service.create("budget", draft);
		expect(schedule.splits).toMatchObject([
			{
				amount: -1000,
				categoryId: "rent",
				payeeId: "landlord",
				memo: "Rent",
				tags: [{ id: tag.id }],
			},
			{
				amount: -500,
				categoryId: "rent",
				transferAccountId: "brokerage",
				tags: [],
			},
		]);
		expect(() =>
			service.update("budget", schedule.id, { amount: -1600 }),
		).toThrow(/sum/);
		expect(
			service.update("budget", schedule.id, { memo: "New memo" }).splits,
		).toEqual(schedule.splits);
		expect(() =>
			service.update("budget", schedule.id, {
				splits: [{ amount: -1500, transferAccountId: "brokerage" }],
			}),
		).toThrow(/require a category/);
		expect(service.list("budget")).toHaveLength(1);
		expect(
			service.update("budget", schedule.id, { splits: [], categoryId: "rent" }),
		).toMatchObject({ categoryId: "rent", splits: [] });
	});

	it("keeps split templates available to Tag usage, Category reassignment, and JSON export", () => {
		const tags = new TagService(db);
		const tag = tags.create("budget", { name: "Bills" });
		const categories = new CategoryService(db);
		const replacement = categories.createCategory("budget", "group", {
			name: "Housing",
		});
		const schedule = service.create("budget", {
			...base,
			categoryId: null,
			tagIds: [tag.id],
			splits: [
				{
					amount: -1000,
					categoryId: "rent",
					payeeId: "landlord",
					tagIds: [tag.id],
				},
				{
					amount: -500,
					categoryId: "rent",
					transferAccountId: "brokerage",
					tagIds: [tag.id],
				},
			],
		});
		expect(tags.getById("budget", tag.id).usage).toMatchObject({
			scheduledTransactions: 3,
			total: 3,
		});
		expect(() => new AccountService(db).delete("budget", "brokerage")).toThrow(
			/schedule/i,
		);
		categories.deleteCategory("budget", "rent", replacement.id);
		expect(
			service.list("budget")[0].splits.map(({ categoryId }) => categoryId),
		).toEqual([replacement.id, replacement.id]);
		expect(new ExportService(db).exportBackup("budget", "owner")).toMatchObject(
			{
				scheduledTransactionSplits: expect.arrayContaining([
					expect.objectContaining({
						id: schedule.splits[0].id,
						scheduledTransactionId: schedule.id,
						categoryId: replacement.id,
						payeeId: "landlord",
					}),
					expect.objectContaining({
						id: schedule.splits[1].id,
						scheduledTransactionId: schedule.id,
						categoryId: replacement.id,
						transferAccountId: "brokerage",
					}),
				]),
				scheduledTransactionSplitTags: expect.arrayContaining(
					schedule.splits.map(({ id }) => ({ splitId: id, tagId: tag.id })),
				),
			},
		);
		expect(tags.delete("budget", tag.id).removedUsageCount).toBe(3);
		expect(
			service.list("budget")[0].splits.flatMap(({ tags }) => tags),
		).toEqual([]);
	});

	it("preserves posted split transfer links on metadata edits and protects unconfirmed counterpart deletion", () => {
		const prepared = service.create("budget", {
			...base,
			categoryId: null,
			splits: [
				{ amount: -1000, categoryId: "rent", transferAccountId: "brokerage" },
				{ amount: -400, transferAccountId: "cash" },
				{ amount: -100, categoryId: "rent" },
			],
		});
		const { transactionId } = service.postOccurrence(
			"budget",
			prepared.id,
			prepared.nextDate,
		);
		const ledger = new TransactionService(db);
		const parent = ledger.getById("budget", transactionId);
		const [other] = ledger.list("budget", {
			accountId: "brokerage",
		}).transactions;
		const [cash] = ledger.list("budget", { accountId: "cash" }).transactions;
		expect(cash).toMatchObject({
			amount: 400,
			cleared: true,
			transferTransactionId: parent.id,
		});
		expect(
			ledger.update("budget", other.id, { cleared: true, memo: "settled" }),
		).toMatchObject({
			cleared: true,
			memo: "settled",
			transferTransactionId: parent.id,
		});
		expect(
			ledger.update("budget", parent.id, {
				memo: "updated",
				splits: parent.splits.map(({ categoryId, amount, memo, tags }) => ({
					categoryId,
					amount,
					memo,
					tagIds: tags.map(({ id }) => id),
				})),
			}),
		).toMatchObject({ memo: "updated", splits: parent.splits });
		expect(() =>
			ledger.update("budget", other.id, { date: "2024-02-01" }),
		).toThrow(/split transfer/i);
		expect(() => ledger.delete("budget", other.id)).toThrow(
			/confirm the changes to the parent split/i,
		);
		expect(ledger.list("budget").transactions).toHaveLength(3);
		ledger.delete("budget", parent.id);
		expect(ledger.list("budget").transactions).toEqual([]);
	});

	it("keeps the schedule off the counterpart of a split transfer added to a posted transaction", () => {
		const bill = service.create("budget", base);
		const { transactionId } = service.postOccurrence(
			"budget",
			bill.id,
			bill.nextDate,
		);
		const ledger = new TransactionService(db);
		ledger.update("budget", transactionId, {
			categoryId: null,
			splits: [
				{ amount: -1000, transferAccountId: "cash" },
				{ amount: -500, categoryId: "rent" },
			],
		});

		expect(
			ledger
				.list("budget")
				.transactions.map(({ accountId, scheduledTransactionId }) => [
					accountId,
					scheduledTransactionId,
				])
				.sort(),
		).toEqual([
			["cash", null],
			["checking", bill.id],
		]);
	});

	it("lists schedules sharing a nextDate in creation order, not id order", () => {
		const first = service.create("budget", { ...base, memo: "first" });
		const second = service.create("budget", { ...base, memo: "second" });
		const third = service.create("budget", { ...base, memo: "third" });
		// Ids are random, so pin them against creation order to prove the
		// tie-break does not lean on them.
		for (const [id, newId] of [
			[first.id, "z-id"],
			[second.id, "m-id"],
			[third.id, "a-id"],
		] as const) {
			db.update(schema.scheduledTransaction)
				.set({ id: newId })
				.where(eq(schema.scheduledTransaction.id, id))
				.run();
		}

		expect(service.list("budget").map(({ memo }) => memo)).toEqual([
			"first",
			"second",
			"third",
		]);
	});

	it("lists joined DTOs by nextDate and supports partial update, explicit nulls, and deletion", () => {
		const later = service.create("budget", { ...base, endDate: "2024-04-01" });
		const earlier = service.create("budget", {
			accountId: "savings",
			nextDate: "2024-01-01",
			frequency: "once",
			amount: 250,
		});
		const updated = service.update("budget", later.id, { amount: -2000 });
		expect(service.list("budget")).toEqual([
			{
				...earlier,
				accountName: "Savings",
				payeeId: null,
				payeeName: null,
				categoryId: null,
				categoryName: null,
				endDate: null,
				intervalDays: null,
				memo: null,
			},
			{
				...later,
				accountName: "Checking",
				payeeName: "Landlord",
				categoryName: "Rent",
				amount: -2000,
			},
		]);
		const cleared = service.update("budget", later.id, {
			payeeId: null,
			categoryId: null,
			endDate: null,
			memo: null,
		});
		expect(cleared).toEqual({
			...updated,
			payeeId: null,
			payeeName: null,
			categoryId: null,
			categoryName: null,
			endDate: null,
			memo: null,
		});
		service.delete("budget", later.id);
		expect(service.list("budget")).toEqual([earlier]);
	});

	it("creates and updates same-side transfers only between distinct accounts in the Budget", () => {
		const transfer = service.create("budget", {
			...base,
			transferAccountId: "savings",
		});
		expect(transfer).toMatchObject({
			transferAccountId: "savings",
			transferAccountName: "Savings",
			categoryId: null,
			payeeId: null,
		});
		expect(service.list("budget")).toEqual([transfer]);
		for (const [transferAccountId, status] of [
			["checking", 400],
			["other-account", 404],
		] as const) {
			expect(() =>
				service.create("budget", { ...base, transferAccountId }),
			).toThrow(expect.objectContaining({ status }));
			expect(() =>
				service.update("budget", transfer.id, { transferAccountId }),
			).toThrow(expect.objectContaining({ status }));
		}
		expect(() =>
			service.update("budget", transfer.id, { accountId: "savings" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.list("budget")).toEqual([transfer]);
		expect(
			service.update("budget", transfer.id, { categoryId: "rent" }),
		).toEqual(transfer);
		expect(
			service.update("budget", transfer.id, {
				transferAccountId: null,
				payeeId: "landlord",
				categoryId: "rent",
			}),
		).toMatchObject({
			transferAccountId: null,
			transferAccountName: null,
			payeeId: "landlord",
			categoryId: "rent",
		});
	});

	it("prevents deleting a scheduled transfer destination until the schedule is changed or removed", () => {
		const transfer = service.create("budget", {
			...base,
			transferAccountId: "savings",
		});
		const accounts = new AccountService(db);
		expect(() => accounts.delete("budget", "savings")).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		expect(service.list("budget")).toEqual([transfer]);
		service.delete("budget", transfer.id);
		expect(() => accounts.delete("budget", "savings")).not.toThrow();
	});

	it("validates recurrence invariants on creates and merged patches", () => {
		expect(() =>
			service.create("budget", { ...base, frequency: "custom_days" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.create("budget", { ...base, endDate: "2024-01-30" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		const created = service.create("budget", {
			...base,
			endDate: "2024-02-29",
		});
		expect(() =>
			service.update("budget", created.id, {
				nextDate: "2024-03-01",
				expectedNextDate: created.nextDate,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.update("budget", created.id, { frequency: "custom_days" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.list("budget")).toEqual([created]);
		expect(
			service.update("budget", created.id, {
				frequency: "custom_days",
				intervalDays: 5,
			}),
		).toMatchObject({ frequency: "custom_days", intervalDays: 5 });
	});

	it("learns the Payee's category from posted occurrences like any reviewed save", () => {
		const learned = () =>
			new PayeeService(db).getById("budget", "landlord").autoCategoryId;
		const scheduled = service.create("budget", {
			...base,
			nextDate: "2026-01-31",
		});
		service.postOccurrence("budget", scheduled.id, "2026-01-31");
		expect(learned()).toBeNull();
		service.postOccurrence("budget", scheduled.id, "2026-02-28");
		expect(learned()).toBe("rent");
	});

	it("posts a normal transaction at nextDate with scheduledTransactionId and preserves anchorDay across month-end clamping", () => {
		const scheduled = service.create("budget", {
			...base,
			nextDate: "2026-01-31",
		});
		expect(scheduled).toMatchObject({
			autoPost: true,
			status: "active",
			anchorDay: 31,
		});
		const first = service.postOccurrence(
			"budget",
			scheduled.id,
			scheduled.nextDate,
		);
		expect(first).toEqual({
			transactionId: expect.any(String),
			nextDate: "2026-02-28",
			completed: false,
		});
		expect(db.select().from(schema.transaction).all()).toMatchObject([
			{
				id: first.transactionId,
				accountId: "checking",
				date: "2026-01-31",
				amount: -1500,
				categoryId: "rent",
				payeeId: "landlord",
				memo: "Rent payment",
				cleared: false,
				reconciled: false,
				reviewStatus: "reviewed",
				reviewerId: null,
				reviewNote: null,
				entryKind: "normal",
				scheduledTransactionId: scheduled.id,
			},
		]);
		expect(service.list("budget")).toEqual([
			{ ...scheduled, nextDate: "2026-02-28", anchorDay: 31 },
		]);

		// Updating memo while keeping the clamped date preserves anchorDay 31
		service.update("budget", scheduled.id, {
			nextDate: "2026-02-28",
			expectedNextDate: "2026-02-28",
			memo: "Updated rent",
		});
		const second = service.postOccurrence("budget", scheduled.id, "2026-02-28");
		expect(second).toEqual({
			transactionId: expect.any(String),
			nextDate: "2026-03-31",
			completed: false,
		});

		// Explicitly changing nextDate resets anchorDay
		const reanchored = service.update("budget", scheduled.id, {
			nextDate: "2026-04-15",
			expectedNextDate: "2026-03-31",
		});
		expect(reanchored.anchorDay).toBe(15);
	});

	it("reanchors to nextDate when editing frequency leaves nextDate off the prior anchor day", () => {
		const twice = service.create("budget", {
			...base,
			frequency: "twice_a_month",
			nextDate: "2026-02-01",
		});
		expect(twice.anchorDay).toBe(1);
		expect(
			service.postOccurrence("budget", twice.id, "2026-02-01"),
		).toMatchObject({
			nextDate: "2026-02-15",
			completed: false,
		});

		const monthly = service.update("budget", twice.id, {
			frequency: "monthly",
		});
		expect(monthly).toMatchObject({
			frequency: "monthly",
			nextDate: "2026-02-15",
			anchorDay: 15,
		});
		expect(
			service.postOccurrence("budget", twice.id, "2026-02-15"),
		).toMatchObject({
			nextDate: "2026-03-15",
			completed: false,
		});

		// Skipping and undoing the Skip restores nextDate because the anchor matches the monthly cadence
		expect(service.skipOccurrence("budget", twice.id, "2026-03-15")).toEqual({
			nextDate: "2026-04-15",
			completed: false,
		});
		expect(
			service.undoOccurrenceOverride(
				"budget",
				twice.id,
				"2026-03-15",
				"editor",
			),
		).toEqual({
			nextDate: "2026-03-15",
			completed: false,
		});
	});

	it("preserves a clamped month-end anchor across month-based edits and resets on non-anchored cadences", () => {
		const scheduled = service.create("budget", {
			...base,
			frequency: "monthly",
			nextDate: "2026-01-31",
		});
		expect(
			service.postOccurrence("budget", scheduled.id, "2026-01-31"),
		).toMatchObject({
			nextDate: "2026-02-28",
			completed: false,
		});

		// Omitting nextDate on a memo-only edit or another month-based cadence preserves anchorDay 31
		expect(
			service.update("budget", scheduled.id, { memo: "Quarterly rent" }),
		).toMatchObject({
			nextDate: "2026-02-28",
			anchorDay: 31,
		});
		const quarterly = service.update("budget", scheduled.id, {
			frequency: "every_3_months",
		});
		expect(quarterly).toMatchObject({
			frequency: "every_3_months",
			nextDate: "2026-02-28",
			anchorDay: 31,
		});
		expect(
			service.postOccurrence("budget", scheduled.id, "2026-02-28"),
		).toMatchObject({
			nextDate: "2026-05-31",
			completed: false,
		});
		expect(
			service.postOccurrence("budget", scheduled.id, "2026-05-31"),
		).toMatchObject({
			nextDate: "2026-08-31",
			completed: false,
		});

		// Switching a clamped date to a non-anchored cadence reanchors to nextDate's day of month
		const clamped = service.create("budget", {
			...base,
			frequency: "monthly",
			nextDate: "2026-01-31",
		});
		service.postOccurrence("budget", clamped.id, "2026-01-31");
		expect(
			service.update("budget", clamped.id, { frequency: "weekly" }),
		).toMatchObject({
			frequency: "weekly",
			nextDate: "2026-02-28",
			anchorDay: 28,
		});
	});

	it("reanchors when switching from a day-based cadence even if nextDate coincidentally matches the stale anchor", () => {
		// Case 1: weekly created on 2026-01-01 (anchorDay 1), advanced twice to 2026-01-15 -> twice_a_month
		const weeklyFirst = service.create("budget", {
			...base,
			frequency: "weekly",
			nextDate: "2026-01-01",
		});
		expect(weeklyFirst.anchorDay).toBe(1);
		service.postOccurrence("budget", weeklyFirst.id, "2026-01-01");
		expect(
			service.postOccurrence("budget", weeklyFirst.id, "2026-01-08"),
		).toMatchObject({
			nextDate: "2026-01-15",
			completed: false,
		});

		const twice = service.update("budget", weeklyFirst.id, {
			frequency: "twice_a_month",
		});
		expect(twice).toMatchObject({
			frequency: "twice_a_month",
			nextDate: "2026-01-15",
			anchorDay: 15,
		});
		expect(
			service.postOccurrence("budget", weeklyFirst.id, "2026-01-15"),
		).toMatchObject({
			nextDate: "2026-01-30",
			completed: false,
		});

		// Case 2: weekly created on 2026-01-31 (anchorDay 31), advanced 4 weeks to 2026-02-28 -> monthly
		const weeklyMonthEnd = service.create("budget", {
			...base,
			frequency: "weekly",
			nextDate: "2026-01-31",
		});
		expect(weeklyMonthEnd.anchorDay).toBe(31);
		for (const dueDate of [
			"2026-01-31",
			"2026-02-07",
			"2026-02-14",
			"2026-02-21",
		] as const) {
			service.postOccurrence("budget", weeklyMonthEnd.id, dueDate);
		}

		const monthly = service.update("budget", weeklyMonthEnd.id, {
			frequency: "monthly",
		});
		expect(monthly).toMatchObject({
			frequency: "monthly",
			nextDate: "2026-02-28",
			anchorDay: 28,
		});
		expect(
			service.postOccurrence("budget", weeklyMonthEnd.id, "2026-02-28"),
		).toMatchObject({
			nextDate: "2026-03-28",
			completed: false,
		});
	});

	it.each([
		{
			mode: "zero_based",
			from: "checking",
			to: "cash",
			categoryId: "rent",
			sourceCategory: null,
			destinationCategory: null,
		},
		{
			mode: "zero_based",
			from: "brokerage",
			to: "retirement",
			categoryId: "rent",
			sourceCategory: null,
			destinationCategory: null,
		},
		{
			mode: "zero_based",
			from: "brokerage",
			to: "cash",
			categoryId: "rent",
			sourceCategory: null,
			destinationCategory: "rent",
		},
		{
			mode: "zero_based",
			from: "cash",
			to: "brokerage",
			categoryId: "rent",
			sourceCategory: "rent",
			destinationCategory: null,
		},
		{
			mode: "forecast",
			from: "checking",
			to: "brokerage",
			categoryId: null,
			sourceCategory: null,
			destinationCategory: null,
		},
	] as const)(
		"posts reciprocal entries for $from → $to in $mode",
		({ mode, from, to, categoryId, sourceCategory, destinationCategory }) => {
			db.update(schema.budget)
				.set({ mode })
				.where(eq(schema.budget.id, "budget"))
				.run();
			const tag = new TagService(db).create("budget", {
				name: "Planned",
				color: "teal",
			});
			const schedule = service.create("budget", {
				...base,
				accountId: from,
				transferAccountId: to,
				categoryId,
				tagIds: [tag.id],
				memo: "Sweep",
			});
			const posted = service.postOccurrence(
				"budget",
				schedule.id,
				schedule.nextDate,
			);
			expect(posted.nextDate).toBe("2024-02-29");
			const ledger = new TransactionService(db);
			const source = ledger.getById("budget", posted.transactionId);
			expect(source).toMatchObject({
				accountId: from,
				amount: -1500,
				cleared: from === "cash",
				categoryId: sourceCategory,
				payeeId: null,
				date: "2024-01-31",
				memo: "Sweep",
				scheduledTransactionId: schedule.id,
				transferTransactionId: expect.any(String),
				tags: schedule.tags,
			});
			const counterpart = ledger.getById(
				"budget",
				source.transferTransactionId as string,
			);
			expect(counterpart).toMatchObject({
				accountId: to,
				amount: 1500,
				cleared: to === "cash",
				categoryId: destinationCategory,
				payeeId: null,
				date: "2024-01-31",
				memo: "Sweep",
				scheduledTransactionId: null,
				transferTransactionId: source.id,
				tags: schedule.tags,
			});
		},
	);

	it.each(["checking", "savings"])(
		"rejects Enter Now when transfer account %s is closed without posting either leg",
		(closedId) => {
			const schedule = service.create("budget", {
				...base,
				transferAccountId: "savings",
			});
			db.update(schema.financialAccount)
				.set({ closed: true })
				.where(eq(schema.financialAccount.id, closedId))
				.run();
			expect(() =>
				service.postOccurrence("budget", schedule.id, schedule.nextDate),
			).toThrow(expect.objectContaining({ status: 409 }));
			expect(new TransactionService(db).list("budget").transactions).toEqual(
				[],
			);
			expect(service.list("budget")).toEqual([schedule]);
		},
	);

	it("auto-clears posted transactions on cash accounts and leaves non-cash accounts uncleared", () => {
		const cashSchedule = service.create("budget", {
			accountId: "cash",
			categoryId: "rent",
			payeeId: "landlord",
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -500,
			autoPost: false,
		});
		expect(cashSchedule.autoPost).toBe(false);

		const posted = service.postOccurrence(
			"budget",
			cashSchedule.id,
			cashSchedule.nextDate,
		);
		const tx = new TransactionService(db).getById(
			"budget",
			posted.transactionId,
		);
		expect(tx).toMatchObject({
			accountId: "cash",
			cleared: true,
			reviewStatus: "reviewed",
			scheduledTransactionId: cashSchedule.id,
		});
	});

	it("supports all 14 frequencies and preserves anchor day across leap-year advances", () => {
		const created = [
			"once",
			"daily",
			"weekly",
			"biweekly",
			"twice_a_month",
			"every_4_weeks",
			"monthly",
			"every_other_month",
			"every_3_months",
			"every_4_months",
			"twice_a_year",
			"yearly",
			"every_other_year",
			"custom_days",
		] as const;
		for (const frequency of created) {
			const schedule = service.create("budget", {
				accountId: "checking",
				frequency,
				intervalDays: frequency === "custom_days" ? 10 : null,
				nextDate: "2026-01-31",
				amount: -100,
			});
			expect(schedule.frequency).toBe(frequency);
		}

		// Leap-year yearly sequence: 2024-02-29 -> 2025-02-28 -> 2026-02-28 -> 2027-02-28 -> 2028-02-29
		const leap = service.create("budget", {
			accountId: "checking",
			frequency: "yearly",
			nextDate: "2024-02-29",
			amount: -100,
		});
		expect(
			service.skipOccurrence("budget", leap.id, leap.nextDate).nextDate,
		).toBe("2025-02-28");
		expect(
			service.skipOccurrence("budget", leap.id, "2025-02-28").nextDate,
		).toBe("2026-02-28");
		expect(
			service.skipOccurrence("budget", leap.id, "2026-02-28").nextDate,
		).toBe("2027-02-28");
		expect(
			service.skipOccurrence("budget", leap.id, "2027-02-28").nextDate,
		).toBe("2028-02-29");
	});

	it("posts a yearly leap-day occurrence, allows the inclusive end date, then transitions to ended instead of deleting", () => {
		const scheduled = service.create("budget", {
			...base,
			frequency: "yearly",
			nextDate: "2024-02-29",
			endDate: "2025-02-28",
		});
		expect(
			service.postOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toMatchObject({
			nextDate: "2025-02-28",
			completed: false,
		});
		expect(
			service.postOccurrence("budget", scheduled.id, "2025-02-28"),
		).toMatchObject({
			nextDate: null,
			completed: true,
		});
		expect(
			db
				.select({
					date: schema.transaction.date,
					scheduledTransactionId: schema.transaction.scheduledTransactionId,
				})
				.from(schema.transaction)
				.all(),
		).toEqual([
			{ date: "2024-02-29", scheduledTransactionId: scheduled.id },
			{ date: "2025-02-28", scheduledTransactionId: scheduled.id },
		]);
		expect(service.list("budget")).toEqual([
			{ ...scheduled, nextDate: "2025-02-28", status: "ended" },
		]);
	});

	it("transitions a one-time schedule to ended after posting and retains historical transaction link", () => {
		const scheduled = service.create("budget", { ...base, frequency: "once" });
		const posted = service.postOccurrence(
			"budget",
			scheduled.id,
			scheduled.nextDate,
		);
		expect(posted).toEqual({
			transactionId: expect.any(String),
			nextDate: null,
			completed: true,
		});
		expect(service.list("budget")).toEqual([{ ...scheduled, status: "ended" }]);
		const tx = new TransactionService(db).getById(
			"budget",
			posted.transactionId,
		);
		expect(tx.scheduledTransactionId).toBe(scheduled.id);

		// Deleting the ended schedule sets scheduledTransactionId to null on the historical transaction
		service.delete("budget", scheduled.id);
		expect(
			new TransactionService(db).getById("budget", posted.transactionId)
				.scheduledTransactionId,
		).toBeNull();
	});

	it("skips without inserting a transaction and transitions to ended when advancing past endDate", () => {
		const scheduled = service.create("budget", {
			...base,
			frequency: "custom_days",
			intervalDays: 5,
			endDate: "2024-02-05",
		});
		expect(
			service.skipOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toEqual({
			nextDate: "2024-02-05",
			completed: false,
		});
		expect(service.list("budget")).toEqual([
			{ ...scheduled, nextDate: "2024-02-05" },
		]);
		expect(
			service.skipOccurrence("budget", scheduled.id, "2024-02-05"),
		).toEqual({
			nextDate: null,
			completed: true,
		});
		expect(service.list("budget")).toEqual([
			{ ...scheduled, nextDate: "2024-02-05", status: "ended" },
		]);
		expect(db.select().from(schema.transaction).all()).toEqual([]);
	});

	it("supports active/paused/ended lifecycle transitions and blocks post/skip when paused or ended", () => {
		const scheduled = service.create("budget", base);
		const paused = service.update("budget", scheduled.id, { status: "paused" });
		expect(paused.status).toBe("paused");
		expect(() =>
			service.postOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toThrow(expect.objectContaining({ status: 409 }));
		expect(() =>
			service.skipOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toThrow(expect.objectContaining({ status: 409 }));

		const ended = service.update("budget", scheduled.id, { status: "ended" });
		expect(ended.status).toBe("ended");
		expect(() =>
			service.postOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toThrow(expect.objectContaining({ status: 409 }));
		expect(() =>
			service.skipOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toThrow(expect.objectContaining({ status: 409 }));

		const resumed = service.update("budget", scheduled.id, {
			status: "active",
		});
		expect(resumed).toMatchObject({
			status: "active",
			nextDate: scheduled.nextDate,
		});
		expect(
			service.skipOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toEqual({
			nextDate: "2024-02-29",
			completed: false,
		});
	});

	it.each([
		["reached its end date", { endDate: "2024-02-29" }],
		["was a one-time reminder entered by hand", { frequency: "once" }],
	] as const)(
		"refuses to resume a schedule that %s, leaving it ended",
		(_, overrides) => {
			const { id, nextDate } = service.create("budget", {
				...base,
				...overrides,
				autoPost: false,
			});
			let date: string | null = nextDate;
			while (date !== null) {
				date = service.postOccurrence("budget", id, date).nextDate;
			}
			const ended = service.getById("budget", id);
			expect(ended.status).toBe("ended");

			expect(() =>
				service.update("budget", id, { status: "active", memo: "Again" }),
			).toThrow(
				expect.objectContaining({
					status: 409,
					message:
						"This schedule has no occurrences left. Change its end date or next date to resume it.",
				}),
			);
			expect(service.getById("budget", id)).toEqual(ended);
		},
	);

	it("resumes on the first unresolved occurrence once the end date is extended", () => {
		const { id } = service.create("budget", {
			...base,
			endDate: "2024-02-29",
		});
		service.catchUp("budget", new Date("2024-03-15T12:00:00Z"));
		service.update("budget", id, { endDate: "2024-04-30" });

		expect(service.update("budget", id, { status: "active" })).toMatchObject({
			status: "active",
			nextDate: "2024-03-31",
		});
		expect(service.postOccurrence("budget", id, "2024-03-31")).toMatchObject({
			nextDate: "2024-04-30",
			completed: false,
		});
		service.catchUp("budget", new Date("2024-04-15T12:00:00Z"));
		expect(service.getById("budget", id)).toMatchObject({
			status: "active",
			nextDate: "2024-04-30",
		});
	});

	it("resumes past skipped and linked occurrences, using the end date set by the same update", () => {
		const { id } = service.create("budget", {
			...base,
			endDate: "2024-01-31",
			autoPost: false,
		});
		service.skipOccurrence("budget", id, "2024-01-31");
		const { id: paidBy } = new TransactionService(db).create("budget", {
			accountId: "checking",
			date: "2024-02-29",
			amount: -1500,
			payeeId: "landlord",
			categoryId: "rent",
		});
		db.insert(schema.scheduledTransactionOccurrence)
			.values({
				scheduledTransactionId: id,
				occurrenceDate: "2024-02-29",
				status: "linked",
				linkedTransactionId: paidBy,
			})
			.run();

		expect(
			service.update("budget", id, {
				status: "active",
				endDate: "2024-03-31",
			}),
		).toMatchObject({ status: "active", nextDate: "2024-03-31" });
	});

	it("refuses to resume when the only occurrence before the end date was skipped", () => {
		const { id } = service.create("budget", {
			...base,
			endDate: "2024-02-15",
			autoPost: false,
		});
		service.skipOccurrence("budget", id, "2024-01-31");

		expect(() => service.update("budget", id, { status: "active" })).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		expect(service.getById("budget", id)).toMatchObject({
			status: "ended",
			nextDate: "2024-01-31",
		});
	});

	it("keeps an explicit next date when resuming, even a skipped one", () => {
		const { id } = service.create("budget", {
			...base,
			endDate: "2024-02-15",
			autoPost: false,
		});
		service.skipOccurrence("budget", id, "2024-01-31");

		expect(
			service.update("budget", id, {
				status: "active",
				nextDate: "2024-01-31",
				expectedNextDate: "2024-01-31",
			}),
		).toMatchObject({ status: "active", nextDate: "2024-01-31" });
	});

	it("rejects posting to a closed account without changing the schedule", () => {
		const scheduled = service.create("budget", base);
		db.update(schema.financialAccount)
			.set({ closed: true })
			.where(eq(schema.financialAccount.id, "checking"))
			.run();
		expect(() =>
			service.postOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toThrow(expect.objectContaining({ status: 409 }));
		expect(service.list("budget")).toEqual([scheduled]);
		expect(db.select().from(schema.transaction).all()).toEqual([]);
		expect(
			service.skipOccurrence("budget", scheduled.id, scheduled.nextDate),
		).toMatchObject({
			nextDate: "2024-02-29",
			completed: false,
		});
	});

	it.each([null, "savings"])(
		"rolls back the ledger posting for destination %s if advancing the schedule fails",
		(transferAccountId) => {
			const scheduled = service.create("budget", {
				...base,
				transferAccountId,
			});
			db.run(
				sql`create trigger fail_schedule_update before update on scheduled_transaction begin select raise(abort, 'test failure'); end`,
			);
			expect(() =>
				service.postOccurrence("budget", scheduled.id, scheduled.nextDate),
			).toThrow();
			expect(service.list("budget")).toEqual([scheduled]);
			expect(new TransactionService(db).list("budget").transactions).toEqual(
				[],
			);
		},
	);

	it("isolates schedule IDs and rejects cross-budget account, payee, and category references", () => {
		const scheduled = service.create("budget", base);
		const other = service.create("other", {
			...base,
			accountId: "other-account",
			categoryId: "other-category",
			payeeId: "other-payee",
		});
		for (const patch of [
			{ accountId: "other-account" },
			{ payeeId: "other-payee" },
			{ categoryId: "other-category" },
		]) {
			expect(() => service.create("budget", { ...base, ...patch })).toThrow(
				expect.objectContaining({ status: 404 }),
			);
			expect(() => service.update("budget", scheduled.id, patch)).toThrow(
				expect.objectContaining({ status: 404 }),
			);
		}
		expect(() => service.update("other", scheduled.id, {})).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.delete("other", scheduled.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() =>
			service.postOccurrence("other", scheduled.id, scheduled.nextDate),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			service.skipOccurrence("other", scheduled.id, scheduled.nextDate),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(service.list("budget")).toEqual([scheduled]);
		expect(service.list("other")).toEqual([other]);
		expect(db.select().from(schema.transaction).all()).toEqual([]);
	});

	it("attaches multiple tags, validates budget ownership and RBAC, and carries tags onto posted occurrences", () => {
		const tags = new TagService(db);
		const tax = tags.create("budget", { name: "Tax", color: "purple" });
		const business = tags.create("budget", {
			name: "Business",
			color: "teal",
		});
		const foreignTag = tags.create("other", { name: "Foreign", color: "red" });

		// Reject foreign-budget tags and Viewer writes
		expect(() =>
			service.create("budget", { ...base, tagIds: [foreignTag.id] }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			service.create("budget", { ...base, tagIds: [tax.id] }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));

		const created = service.create(
			"budget",
			{ ...base, frequency: "once", tagIds: [business.id, tax.id, tax.id] },
			"owner",
		);
		expect(created.tags).toEqual([
			{ id: tax.id, name: "Tax", color: "purple", isArchived: false },
			{ id: business.id, name: "Business", color: "teal", isArchived: false },
		]);

		// Viewer blocked on update, post, skip, delete
		expect(() =>
			service.update("budget", created.id, { tagIds: [tax.id] }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.postOccurrence("budget", created.id, created.nextDate, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.skipOccurrence("budget", created.id, created.nextDate, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() => service.delete("budget", created.id, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);

		// Reject foreign tag on update
		expect(() =>
			service.update("budget", created.id, { tagIds: [foreignTag.id] }),
		).toThrow(expect.objectContaining({ status: 404 }));

		// Posting a one-time schedule copies tags onto the created transaction before completing
		const posted = service.postOccurrence(
			"budget",
			created.id,
			created.nextDate,
			"editor",
		);
		expect(posted.completed).toBe(true);
		const tx = new TransactionService(db).getById(
			"budget",
			posted.transactionId,
		);
		expect(tx.tags).toEqual([
			{ id: tax.id, name: "Tax", color: "purple", isArchived: false },
			{ id: business.id, name: "Business", color: "teal", isArchived: false },
		]);

		// Deleting a tag cascades cleanly off remaining schedules (including ended schedules)
		const recurring = service.create("budget", {
			...base,
			tagIds: [tax.id, business.id],
		});
		tags.delete("budget", tax.id, "owner");
		expect(service.list("budget")).toEqual([
			{
				...created,
				status: "ended",
				tags: [
					{
						id: business.id,
						name: "Business",
						color: "teal",
						isArchived: false,
					},
				],
			},
			{
				...recurring,
				tags: [
					{
						id: business.id,
						name: "Business",
						color: "teal",
						isArchived: false,
					},
				],
			},
		]);
	});
});
