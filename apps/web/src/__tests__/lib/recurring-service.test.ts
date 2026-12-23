import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { CreateScheduledInput } from "@/lib/contracts/planning";
import {
	canEnterOccurrence,
	type RecurringOccurrenceDto,
} from "@/lib/contracts/recurring";
import { generateId } from "@/lib/id";
import { CategoryService } from "@/lib/services/category-service";
import { RecurringService } from "@/lib/services/recurring-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** Noon UTC on 2026-03-15: "today" for every test unless stated. */
const NOW = new Date("2026-03-15T12:00:00Z");

describe("RecurringService", () => {
	let db: ReturnType<typeof createTestDb>;
	let schedules: ScheduledTransactionService;
	let recurring: RecurringService;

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
				{
					id: "other-checking",
					budgetId: "other",
					name: "Other Checking",
					type: "checking",
				},
			])
			.run();
		db.insert(schema.payee)
			.values([
				{ id: "apple", budgetId: "budget", name: "Apple" },
				{ id: "landlord", budgetId: "budget", name: "Landlord" },
				{ id: "employer", budgetId: "budget", name: "Employer" },
			])
			.run();
		schedules = new ScheduledTransactionService(db);
		recurring = new RecurringService(db);
	});

	function schedule(input: Partial<CreateScheduledInput>): string {
		return schedules.create("budget", {
			accountId: "checking",
			frequency: "monthly",
			nextDate: "2026-03-03",
			amount: -299,
			payeeId: "apple",
			autoPost: false,
			...input,
		}).id;
	}

	/** A Tracking Account, across the boundary from Checking. */
	function trackingAccount() {
		db.insert(schema.financialAccount)
			.values({
				id: "brokerage",
				budgetId: "budget",
				name: "Brokerage",
				type: "other_asset",
				onBudget: false,
			})
			.run();
	}

	function spendingCategory(): string {
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Bills" });
		return categories.createCategory("budget", group.id, { name: "Investing" })
			.id;
	}

	function ledgerRow(
		values: Partial<typeof schema.transaction.$inferInsert> & {
			date: string;
			amount: number;
		},
	): string {
		const id = generateId();
		db.insert(schema.transaction)
			.values({
				id,
				accountId: "checking",
				payeeId: "apple",
				cleared: false,
				reviewStatus: "reviewed",
				...values,
			})
			.run();
		return id;
	}

	function month(value = "2026-03", now = NOW) {
		return recurring.getMonth("budget", value, now);
	}

	function postedRows(scheduleId: string) {
		return db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.scheduledTransactionId, scheduleId))
			.all();
	}

	describe("confirmation gate", () => {
		it("keeps an unconfirmed auto-post Due / Awaiting confirmation, never Paid or Missed, until it is cleared", () => {
			const bill = schedule({
				payeeId: "landlord",
				nextDate: "2026-03-05",
				amount: -5_500,
				autoPost: true,
			});
			schedules.catchUp("budget", NOW);
			const [posted] = postedRows(bill);
			expect(posted).toMatchObject({
				date: "2026-03-05",
				cleared: false,
				reviewStatus: "needs_review",
			});

			const awaiting = {
				scheduleId: bill,
				dueDate: "2026-03-05",
				status: "upcoming",
				awaitingConfirmation: true,
				delta: null,
				resolution: {
					transactionId: posted.id,
					date: "2026-03-05",
					amount: -5_500,
					via: "schedule",
				},
			};
			// Due 10 days ago, and still awaiting months later.
			expect(month().occurrences).toMatchObject([awaiting]);
			expect(
				month("2026-03", new Date("2026-09-01T12:00:00Z")).occurrences,
			).toMatchObject([awaiting]);

			new TransactionService(db).update("budget", posted.id, { cleared: true });
			expect(month().occurrences).toMatchObject([
				{
					...awaiting,
					status: "paid_as_expected",
					awaitingConfirmation: false,
				},
			]);
		});

		it("marks an uncleared auto-post Paid once it is reviewed", () => {
			const bill = schedule({ nextDate: "2026-03-05", autoPost: true });
			schedules.catchUp("budget", NOW);
			const [posted] = postedRows(bill);

			new TransactionService(db).update("budget", posted.id, {
				reviewStatus: "reviewed",
			});

			expect(month().occurrences).toMatchObject([
				{ status: "paid_as_expected", awaitingConfirmation: false },
			]);
		});

		it("shows Paid (amount changed) with the exact delta when the confirmed row differs", () => {
			const bill = schedule({
				payeeId: "landlord",
				nextDate: "2026-03-05",
				amount: -5_500,
				autoPost: true,
			});
			schedules.catchUp("budget", NOW);
			const [posted] = postedRows(bill);

			new TransactionService(db).update("budget", posted.id, {
				amount: -5_800,
				cleared: true,
			});

			expect(month().occurrences).toMatchObject([
				{
					status: "paid_amount_changed",
					expectedAmount: -5_500,
					delta: -300,
					resolution: { transactionId: posted.id, amount: -5_800 },
				},
			]);
		});

		it("counts a manually posted occurrence as Paid, even after its date is edited", () => {
			const bill = schedule({ nextDate: "2026-03-05" });
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-05",
			);
			new TransactionService(db).update("budget", transactionId, {
				date: "2026-04-02",
			});

			expect(month().occurrences).toMatchObject([
				{
					scheduleId: bill,
					dueDate: "2026-03-05",
					status: "paid_as_expected",
					resolution: { transactionId, date: "2026-04-02", via: "schedule" },
				},
			]);
			// Its due date stays in March, so April lists only April's occurrence.
			expect(month("2026-04").occurrences).toMatchObject([
				{ dueDate: "2026-04-05", status: "upcoming", resolution: null },
			]);
		});

		it("ties two edited linked rows to different occurrences, even when both lie nearer the same one", () => {
			const bill = schedule({ frequency: "weekly", nextDate: "2026-03-01" });
			const ledger = new TransactionService(db);
			const first = schedules.postOccurrence("budget", bill, "2026-03-01");
			const second = schedules.postOccurrence("budget", bill, "2026-03-08");
			ledger.update("budget", first.transactionId, { date: "2026-03-05" });
			ledger.update("budget", second.transactionId, { date: "2026-03-06" });

			expect(resolved().slice(0, 2)).toEqual([
				{
					scheduleId: bill,
					dueDate: "2026-03-01",
					status: "paid_as_expected",
					transactionId: expect.any(String),
					via: "schedule",
				},
				{
					scheduleId: bill,
					dueDate: "2026-03-08",
					status: "paid_as_expected",
					transactionId: expect.any(String),
					via: "schedule",
				},
			]);
		});

		it("ignores a hidden linked row", () => {
			const bill = schedule({ nextDate: "2026-03-05" });
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-05",
			);
			db.update(schema.transaction)
				.set({ isHidden: true, cleared: true })
				.where(eq(schema.transaction.id, transactionId))
				.run();

			expect(month().occurrences).toMatchObject([
				{ scheduleId: bill, status: "missed", resolution: null },
			]);
		});

		it("loads linked rows only near the month: one edited more than two weeks past it no longer resolves", () => {
			const bill = schedule({ nextDate: "2026-03-05" });
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-05",
			);
			const ledger = new TransactionService(db);
			ledger.update("budget", transactionId, { date: "2026-04-14" });
			expect(month().occurrences).toMatchObject([
				{ status: "paid_as_expected", resolution: { transactionId } },
			]);

			ledger.update("budget", transactionId, { date: "2026-04-15" });
			expect(month().occurrences).toMatchObject([
				{ status: "missed", resolution: null },
			]);
		});

		it("never lets an earlier occurrence's linked row resolve a later occurrence", () => {
			const bill = schedule({
				payeeId: "landlord",
				nextDate: "2026-01-05",
				amount: -5_500,
			});
			const ledger = new TransactionService(db);
			const jan = schedules.postOccurrence("budget", bill, "2026-01-05");
			const feb = schedules.postOccurrence("budget", bill, "2026-02-05");
			ledger.update("budget", jan.transactionId, { cleared: true });
			ledger.update("budget", feb.transactionId, {
				amount: -5_800,
				cleared: true,
			});

			expect(month("2026-01").occurrences).toMatchObject([
				{
					status: "paid_as_expected",
					resolution: { transactionId: jan.transactionId },
				},
			]);
			expect(month("2026-02").occurrences).toMatchObject([
				{
					status: "paid_amount_changed",
					delta: -300,
					resolution: { transactionId: feb.transactionId },
				},
			]);

			ledger.delete("budget", feb.transactionId);
			expect(month("2026-02").occurrences).toMatchObject([
				{ status: "missed", resolution: null },
			]);
		});
	});

	function resolved(result = month()) {
		return result.occurrences.map(
			({ scheduleId, dueDate, status, resolution }) => ({
				scheduleId,
				dueDate,
				status,
				transactionId: resolution?.transactionId ?? null,
				via: resolution?.via ?? null,
			}),
		);
	}

	describe("Payee matching", () => {
		it("resolves two Apple schedules independently: each row pays the occurrence with its amount", () => {
			const music = schedule({ nextDate: "2026-03-03", amount: -299 });
			const cloud = schedule({ nextDate: "2026-03-10", amount: -999 });
			const cleared = ledgerRow({
				date: "2026-03-04",
				amount: -299,
				cleared: true,
				reviewStatus: "needs_review",
			});
			const reviewed = ledgerRow({ date: "2026-03-09", amount: -999 });

			expect(resolved()).toEqual([
				{
					scheduleId: music,
					dueDate: "2026-03-03",
					status: "paid_as_expected",
					transactionId: cleared,
					via: "payee",
				},
				{
					scheduleId: cloud,
					dueDate: "2026-03-10",
					status: "paid_as_expected",
					transactionId: reviewed,
					via: "payee",
				},
			]);
		});

		it("never lets the $9.99 row, 6 days from the 3rd, pay the $2.99 occurrence as an amount change", () => {
			const music = schedule({ nextDate: "2026-03-03", amount: -299 });
			const cloud = schedule({ nextDate: "2026-03-10", amount: -999 });
			const reviewed = ledgerRow({ date: "2026-03-09", amount: -999 });

			expect(resolved()).toEqual([
				{
					scheduleId: music,
					dueDate: "2026-03-03",
					status: "missed",
					transactionId: null,
					via: null,
				},
				{
					scheduleId: cloud,
					dueDate: "2026-03-10",
					status: "paid_as_expected",
					transactionId: reviewed,
					via: "payee",
				},
			]);
		});

		it("prefers each schedule's own amount over a nearer row when the Apple rows cross", () => {
			const music = schedule({ nextDate: "2026-03-03", amount: -299 });
			const cloud = schedule({ nextDate: "2026-03-10", amount: -999 });
			const cloudRow = ledgerRow({ date: "2026-03-05", amount: -999 });
			const musicRow = ledgerRow({ date: "2026-03-08", amount: -299 });

			expect(resolved()).toMatchObject([
				{
					scheduleId: music,
					status: "paid_as_expected",
					transactionId: musicRow,
				},
				{
					scheduleId: cloud,
					status: "paid_as_expected",
					transactionId: cloudRow,
				},
			]);
		});

		it("never trades a row that pays one schedule exactly to another schedule to resolve more occurrences", () => {
			const music = schedule({ nextDate: "2026-03-03", amount: -299 });
			const cloud = schedule({ nextDate: "2026-03-10", amount: -999 });
			// The 3rd can only reach the $9.99 row: the $2.99 one is 12 days away.
			// Pairing them would resolve both occurrences, as amount changes.
			const cloudRow = ledgerRow({ date: "2026-03-09", amount: -999 });
			ledgerRow({ date: "2026-03-15", amount: -299 });

			expect(resolved()).toEqual([
				{
					scheduleId: music,
					dueDate: "2026-03-03",
					status: "missed",
					transactionId: null,
					via: null,
				},
				{
					scheduleId: cloud,
					dueDate: "2026-03-10",
					status: "paid_as_expected",
					transactionId: cloudRow,
					via: "payee",
				},
			]);
		});

		it("never lets a row that pays an occurrence just past the month's edge exactly pay another schedule's occurrence in the month", () => {
			// March lists occurrences through Apr 7, so Apr 8 is out of view.
			const music = schedule({ nextDate: "2026-04-08", amount: -1_000 });
			const cloud = schedule({ nextDate: "2026-03-31", amount: -1_500 });
			const row = ledgerRow({ date: "2026-04-02", amount: -1_000 });

			expect(resolved()).toEqual([
				{
					scheduleId: cloud,
					dueDate: "2026-03-31",
					status: "upcoming",
					transactionId: null,
					via: null,
				},
			]);
			expect(resolved(month("2026-04"))[0]).toEqual({
				scheduleId: music,
				dueDate: "2026-04-08",
				status: "paid_as_expected",
				transactionId: row,
				via: "payee",
			});
		});

		it("never lets a row that pays an occurrence just before the month's edge exactly pay another schedule's occurrence in the month", () => {
			// March lists occurrences from Feb 22, so Feb 21 is out of view.
			schedule({ nextDate: "2026-02-21", amount: -1_000 });
			const cloud = schedule({ nextDate: "2026-03-01", amount: -1_500 });
			ledgerRow({ date: "2026-02-27", amount: -1_000 });

			expect(resolved()).toContainEqual({
				scheduleId: cloud,
				dueDate: "2026-03-01",
				status: "missed",
				transactionId: null,
				via: null,
			});
		});

		it("shows Paid (amount changed) for a confirmed same-sign Payee row with another amount", () => {
			schedule({ payeeId: "landlord", nextDate: "2026-03-05", amount: -5_500 });
			ledgerRow({
				payeeId: "landlord",
				date: "2026-03-06",
				amount: -5_800,
				cleared: true,
			});

			expect(month().occurrences).toMatchObject([
				{ status: "paid_amount_changed", delta: -300 },
			]);
		});

		it("matches only same-sign normal rows within ±7 days of the due date", () => {
			schedule({ nextDate: "2026-03-10", amount: -299 });
			ledgerRow({ date: "2026-03-02", amount: -299 }); // 8 days early
			ledgerRow({ date: "2026-03-18", amount: -299 }); // 8 days late
			ledgerRow({ date: "2026-03-10", amount: 299 }); // a refund
			ledgerRow({ date: "2026-03-10", amount: -299, payeeId: "landlord" });
			ledgerRow({ date: "2026-03-10", amount: -299, entryKind: "adjustment" });
			const otherSchedule = schedule({ nextDate: "2026-04-20" });
			ledgerRow({
				date: "2026-03-10",
				amount: -299,
				scheduledTransactionId: otherSchedule,
			});
			expect(resolved()).toMatchObject([{ status: "missed" }]);

			const edge = ledgerRow({ date: "2026-03-17", amount: -299 });
			expect(resolved()).toMatchObject([
				{ status: "paid_as_expected", transactionId: edge },
			]);
		});

		it("never counts an unconfirmed Payee row: a past occurrence is Missed, and a confirmed row wins", () => {
			schedule({ nextDate: "2026-03-10", amount: -299 });
			ledgerRow({
				date: "2026-03-10",
				amount: -299,
				reviewStatus: "needs_review",
			});
			expect(month().occurrences).toMatchObject([
				{ status: "missed", awaitingConfirmation: false, resolution: null },
			]);

			const confirmed = ledgerRow({
				date: "2026-03-13",
				amount: -299,
				cleared: true,
			});
			expect(resolved()).toMatchObject([
				{ status: "paid_as_expected", transactionId: confirmed },
			]);
		});

		it("ignores Pending Transactions", () => {
			schedule({ nextDate: "2026-03-10", amount: -299 });
			db.insert(schema.bankConnection)
				.values({
					id: "connection",
					budgetId: "budget",
					provider: "simplefin",
					displayName: "SimpleFIN",
					encryptedCredentials: "sealed",
				})
				.run();
			db.insert(schema.pendingTransaction)
				.values({
					id: "pending",
					accountId: "checking",
					bankConnectionId: "connection",
					externalTransactionId: "P-1",
					date: "2026-03-10",
					amount: -299,
					payeeName: "Apple",
					firstSeenAt: NOW,
					expiresAt: NOW,
				})
				.run();

			expect(resolved()).toMatchObject([{ status: "missed", via: null }]);
		});

		it("lets one ledger row resolve at most one occurrence", () => {
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				amount: -500,
			});
			const row = ledgerRow({ date: "2026-03-05", amount: -500 });

			expect(resolved()).toMatchObject([
				{ scheduleId: weekly, dueDate: "2026-03-02", transactionId: row },
				{ scheduleId: weekly, dueDate: "2026-03-09", status: "missed" },
				{ dueDate: "2026-03-16" },
				{ dueDate: "2026-03-23" },
				{ dueDate: "2026-03-30" },
			]);
		});

		it("pairs rows so that as many occurrences as possible resolve, not greedily by nearest date", () => {
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-01",
				amount: -2_000,
			});
			// Nearest-first would give the 5th's row to the 8th (3 days beats 4)
			// and leave the 1st with nothing.
			const fifth = ledgerRow({ date: "2026-03-05", amount: -2_000 });
			const ninth = ledgerRow({ date: "2026-03-09", amount: -2_500 });

			expect(resolved().slice(0, 2)).toEqual([
				{
					scheduleId: weekly,
					dueDate: "2026-03-01",
					status: "paid_as_expected",
					transactionId: fifth,
					via: "payee",
				},
				{
					scheduleId: weekly,
					dueDate: "2026-03-08",
					status: "paid_amount_changed",
					transactionId: ninth,
					via: "payee",
				},
			]);
		});

		it("ignores hidden rows", () => {
			schedule({ nextDate: "2026-03-10", amount: -299 });
			ledgerRow({ date: "2026-03-10", amount: -299, isHidden: true });
			ledgerRow({
				date: "2026-03-10",
				amount: -299,
				isHidden: true,
				cleared: true,
				matchState: "matched",
			});

			expect(resolved()).toMatchObject([{ status: "missed", via: null }]);
		});

		it("never resolves a schedule without a Payee to a row without one", () => {
			schedule({ payeeId: null, nextDate: "2026-03-10", amount: -299 });
			ledgerRow({ payeeId: null, date: "2026-03-10", amount: -299 });
			ledgerRow({
				payeeId: null,
				date: "2026-03-10",
				amount: -299,
				cleared: true,
				matchState: "matched",
			});

			expect(resolved()).toMatchObject([{ status: "missed", via: null }]);
		});

		it("resolves a row near a month boundary to the same occurrence from either month", () => {
			schedule({ frequency: "weekly", nextDate: "2026-02-26", amount: -500 });
			const row = ledgerRow({ date: "2026-03-01", amount: -500 });

			expect(resolved(month("2026-02"))).toMatchObject([
				{ dueDate: "2026-02-26", transactionId: row },
			]);
			expect(resolved(month("2026-03"))[0]).toMatchObject({
				dueDate: "2026-03-05",
				status: "missed",
				transactionId: null,
			});
		});

		it("never records the occurrence or moves nextDate", () => {
			const bill = schedule({ nextDate: "2026-03-03", amount: -299 });
			const row = ledgerRow({ date: "2026-03-04", amount: -299 });
			expect(resolved()).toMatchObject([{ status: "paid_as_expected" }]);

			expect(schedules.list("budget")).toMatchObject([
				{ id: bill, nextDate: "2026-03-03" },
			]);
			expect(new TransactionService(db).getById("budget", row)).toMatchObject({
				scheduledTransactionId: null,
			});
			// Deleting the row leaves the occurrence unresolved again, since getMonth wrote nothing.
			new TransactionService(db).delete("budget", row);
			expect(resolved()).toMatchObject([{ status: "missed", via: null }]);
		});
	});

	describe("Transaction Match", () => {
		function matchedRow(date: string, amount: number, payeeId = "apple") {
			return ledgerRow({
				date,
				amount,
				payeeId,
				cleared: true,
				reviewStatus: "needs_review",
				matchState: "matched",
				externalTransactionId: generateId(),
			});
		}

		it("resolves an occurrence to its Payee's matched row before any nearer Payee row", () => {
			schedule({ nextDate: "2026-03-10", amount: -299 });
			ledgerRow({ date: "2026-03-10", amount: -299, cleared: true });
			const matched = matchedRow("2026-03-17", -299);

			expect(resolved()).toMatchObject([
				{
					status: "paid_as_expected",
					transactionId: matched,
					via: "transaction_match",
				},
			]);
		});

		it("needs the same Payee, the exact amount, the same account and at most 7 days", () => {
			schedule({ payeeId: "employer", nextDate: "2026-03-10", amount: -299 });
			matchedRow("2026-03-17", -299, "apple");
			matchedRow("2026-03-17", -300, "employer");
			matchedRow("2026-03-18", -299, "employer");
			// Only the Payee tier, which spans accounts, takes this one.
			const savings = ledgerRow({
				accountId: "savings",
				payeeId: "employer",
				date: "2026-03-17",
				amount: -299,
				cleared: true,
				matchState: "matched",
			});

			expect(resolved()).toMatchObject([
				{ status: "paid_as_expected", transactionId: savings, via: "payee" },
			]);
		});
	});

	describe("Paused and Ended schedules", () => {
		it.each(["paused", "ended"] as const)(
			"show only linked history when %s",
			(status) => {
				const bill = schedule({ nextDate: "2026-03-03", amount: -299 });
				const { transactionId } = schedules.postOccurrence(
					"budget",
					bill,
					"2026-03-03",
				);
				schedules.update("budget", bill, { status });
				// Nearby Payee rows no longer count.
				ledgerRow({ date: "2026-04-03", amount: -299 });

				expect(resolved()).toEqual([
					{
						scheduleId: bill,
						dueDate: "2026-03-03",
						status: "paid_as_expected",
						transactionId,
						via: "schedule",
					},
				]);
				expect(month("2026-04").occurrences).toEqual([]);
				expect(month("2026-05").occurrences).toEqual([]);
			},
		);

		it("drop a posted occurrence whose linked row was deleted", () => {
			const bill = schedule({ nextDate: "2026-03-03", amount: -299 });
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-03",
			);
			schedules.update("budget", bill, { status: "paused" });
			new TransactionService(db).delete("budget", transactionId);

			expect(month().occurrences).toEqual([]);
		});
	});

	describe("unresolved occurrences", () => {
		it("lists the month's occurrences in date order: Missed before today, Upcoming from today", () => {
			const rent = schedule({
				payeeId: "landlord",
				nextDate: "2026-03-15",
				amount: -150_000,
			});
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				amount: -1_000,
			});

			const result = month();

			expect(result.month).toBe("2026-03");
			expect(result.today).toBe("2026-03-15");
			expect(
				result.occurrences.map(({ scheduleId, dueDate, status }) => [
					scheduleId,
					dueDate,
					status,
				]),
			).toEqual([
				[weekly, "2026-03-02", "missed"],
				[weekly, "2026-03-09", "missed"],
				[rent, "2026-03-15", "upcoming"],
				[weekly, "2026-03-16", "upcoming"],
				[weekly, "2026-03-23", "upcoming"],
				[weekly, "2026-03-30", "upcoming"],
			]);
			expect(
				result.occurrences.find((o) => o.scheduleId === rent),
			).toMatchObject({
				payeeName: "Landlord",
				accountName: "Checking",
				expectedAmount: -150_000,
				awaitingConfirmation: false,
				delta: null,
				resolution: null,
			});
		});

		it("decides today in the budget's timezone", () => {
			db.update(schema.budget)
				.set({ timezone: "America/New_York" })
				.where(eq(schema.budget.id, "budget"))
				.run();
			schedule({ nextDate: "2026-03-15" });

			// Still March 14 in New York.
			const result = month("2026-03", new Date("2026-03-15T03:00:00Z"));

			expect(result.today).toBe("2026-03-14");
			expect(result.occurrences).toMatchObject([
				{ dueDate: "2026-03-15", status: "upcoming" },
			]);
		});

		it("scopes schedules to the budget and rejects an unknown budget", () => {
			schedules.create("other", {
				accountId: "other-checking",
				frequency: "monthly",
				nextDate: "2026-03-03",
				amount: -100,
			});
			expect(month().occurrences).toEqual([]);
			expect(() => recurring.getMonth("missing", "2026-03", NOW)).toThrow(
				"Budget not found",
			);
		});
	});

	describe("Skip and Link overrides", () => {
		/** After both occurrences of the worked example are due. */
		const LATER = new Date("2026-03-20T12:00:00Z");

		function statuses(now = LATER) {
			return month("2026-03", now).occurrences.map(
				({ dueDate, status, resolution }) => [
					dueDate,
					status,
					resolution?.via ?? null,
				],
			);
		}

		it("worked example: a Link beats automatic matching, and a Skip leaves Missed", () => {
			const biweekly = schedule({
				frequency: "biweekly",
				nextDate: "2026-03-01",
				amount: -4_000,
			});
			const row = ledgerRow({
				date: "2026-03-08",
				amount: -4_000,
				cleared: true,
			});

			// Automatic matching gives the row to only one occurrence.
			expect(statuses()).toEqual([
				["2026-03-01", "paid_as_expected", "payee"],
				["2026-03-15", "missed", null],
				["2026-03-29", "upcoming", null],
			]);

			schedules.linkOccurrence("budget", biweekly, "2026-03-15", row, "editor");
			expect(statuses()).toEqual([
				["2026-03-01", "missed", null],
				["2026-03-15", "paid_as_expected", "link"],
				["2026-03-29", "upcoming", null],
			]);

			schedules.skipOccurrence("budget", biweekly, "2026-03-01");
			const result = month("2026-03", LATER).occurrences;
			expect(result.filter(({ status }) => status === "missed")).toEqual([]);
			expect(statuses()).toEqual([
				["2026-03-01", "skipped", null],
				["2026-03-15", "paid_as_expected", "link"],
				["2026-03-29", "upcoming", null],
			]);
		});

		it("takes the confirmation-gated status from the linked transaction, however far from the due date", () => {
			const bill = schedule({ nextDate: "2026-03-03", amount: -299 });
			const late = ledgerRow({
				date: "2026-04-20",
				amount: -350,
				cleared: false,
				reviewStatus: "needs_review",
			});

			schedules.linkOccurrence("budget", bill, "2026-03-03", late, "editor");
			expect(month().occurrences).toMatchObject([
				{
					dueDate: "2026-03-03",
					status: "upcoming",
					awaitingConfirmation: true,
					resolution: { transactionId: late, via: "link" },
				},
			]);

			new TransactionService(db).update("budget", late, { cleared: true });
			expect(month().occurrences).toMatchObject([
				{ status: "paid_amount_changed", delta: -51 },
			]);
			// The linked row never pays the occurrence it sits next to.
			expect(month("2026-04").occurrences).toMatchObject([
				{ dueDate: "2026-04-03", status: "upcoming", resolution: null },
			]);
		});

		it("a linked transaction resolves no other schedule's occurrence", () => {
			const first = schedule({ nextDate: "2026-03-10", amount: -299 });
			const second = schedule({ nextDate: "2026-03-12", amount: -299 });
			const row = ledgerRow({
				date: "2026-03-11",
				amount: -299,
				cleared: true,
			});
			schedules.linkOccurrence("budget", second, "2026-03-12", row, "editor");

			expect(
				month().occurrences.map(({ scheduleId, status }) => [
					scheduleId,
					status,
				]),
			).toEqual([
				[first, "missed"],
				[second, "paid_as_expected"],
			]);
		});

		it("reverts to automatic resolution when the linked transaction is deleted", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const linked = ledgerRow({
				date: "2026-03-01",
				amount: -299,
				cleared: true,
			});
			const nearby = ledgerRow({
				date: "2026-03-04",
				amount: -299,
				cleared: true,
			});
			schedules.linkOccurrence("budget", bill, "2026-03-03", linked, "editor");
			expect(month().occurrences).toMatchObject([
				{ resolution: { transactionId: linked, via: "link" } },
			]);

			new TransactionService(db).delete("budget", linked);

			expect(month().occurrences).toMatchObject([
				{
					status: "paid_as_expected",
					resolution: { transactionId: nearby, via: "payee" },
				},
			]);
		});

		it("reverts to automatic resolution while the linked transaction is hidden, and resolves via link again once unhidden", () => {
			const transactions = new TransactionService(db);
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-03",
			});
			const firstLinked = ledgerRow({
				date: "2026-03-01",
				amount: -299,
				cleared: true,
			});
			const nearby = ledgerRow({
				date: "2026-03-04",
				amount: -299,
				cleared: true,
			});
			const futureLinked = ledgerRow({
				date: "2026-03-20",
				amount: -299,
				cleared: true,
			});
			// Linking 03-03 advances nextDate to 03-10; link 03-10 and 03-24 too.
			const secondLinked = ledgerRow({
				date: "2026-03-12",
				amount: -299,
				cleared: true,
			});
			schedules.linkOccurrence(
				"budget",
				weekly,
				"2026-03-03",
				firstLinked,
				"editor",
			);
			schedules.linkOccurrence(
				"budget",
				weekly,
				"2026-03-10",
				secondLinked,
				"editor",
			);
			schedules.linkOccurrence(
				"budget",
				weekly,
				"2026-03-24",
				futureLinked,
				"editor",
			);

			transactions.update("budget", firstLinked, { isHidden: true });
			transactions.update("budget", secondLinked, { isHidden: true });
			transactions.update("budget", futureLinked, { isHidden: true });

			// Hiding does not rewrite nextDate; 03-03 falls back to Payee matching,
			// 03-10 becomes Missed, 03-24 becomes Upcoming, and none are in history.
			expect(schedules.list("budget")[0].nextDate).toBe("2026-03-17");
			expect(month().occurrences).toMatchObject([
				{
					dueDate: "2026-03-03",
					status: "paid_as_expected",
					override: "linked",
					resolution: { transactionId: nearby, via: "payee" },
				},
				{
					dueDate: "2026-03-10",
					status: "missed",
					override: "linked",
					resolution: null,
				},
				{
					dueDate: "2026-03-17",
					status: "upcoming",
					override: null,
					resolution: null,
				},
				{
					dueDate: "2026-03-24",
					status: "upcoming",
					override: "linked",
					resolution: null,
				},
				{
					dueDate: "2026-03-31",
					status: "upcoming",
					override: null,
					resolution: null,
				},
			]);
			expect(recurring.getScheduleHistory("budget", weekly, NOW)).toEqual([]);

			transactions.update("budget", firstLinked, { isHidden: false });
			transactions.update("budget", secondLinked, { isHidden: false });
			transactions.update("budget", futureLinked, { isHidden: false });

			expect(month().occurrences.slice(0, 4)).toMatchObject([
				{
					dueDate: "2026-03-03",
					status: "paid_as_expected",
					override: "linked",
					resolution: { transactionId: firstLinked, via: "link" },
				},
				{
					dueDate: "2026-03-10",
					status: "paid_as_expected",
					override: "linked",
					resolution: { transactionId: secondLinked, via: "link" },
				},
				{
					dueDate: "2026-03-17",
					status: "upcoming",
					override: null,
					resolution: null,
				},
				{
					dueDate: "2026-03-24",
					status: "paid_as_expected",
					override: "linked",
					resolution: { transactionId: futureLinked, via: "link" },
				},
			]);
			expect(
				recurring
					.getScheduleHistory("budget", weekly, NOW)
					.map(({ dueDate, resolution }) => [dueDate, resolution?.via]),
			).toEqual([
				["2026-03-24", "link"],
				["2026-03-10", "link"],
				["2026-03-03", "link"],
			]);
		});

		it("keeps a Paused schedule's linked history", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const row = ledgerRow({
				date: "2026-03-05",
				amount: -299,
				cleared: true,
			});
			schedules.linkOccurrence("budget", bill, "2026-03-03", row, "editor");
			schedules.update("budget", bill, { status: "paused" });

			expect(month().occurrences).toMatchObject([
				{ dueDate: "2026-03-03", status: "paid_as_expected" },
			]);
		});

		it("Skip records every skipped occurrence, past or future; skipping the next one still advances it", () => {
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				autoPost: true,
			});
			// A future occurrence: nextDate stays.
			expect(schedules.skipOccurrence("budget", weekly, "2026-03-23")).toEqual({
				nextDate: "2026-03-02",
				completed: false,
			});
			// The register's skip-next, from an old view: also recorded.
			expect(schedules.skipOccurrence("budget", weekly, "2026-03-02")).toEqual({
				nextDate: "2026-03-09",
				completed: false,
			});
			// Catch-up posts the 9th and 16th, never the skipped 23rd.
			schedules.catchUp("budget", new Date("2026-03-25T12:00:00Z"));
			expect(
				postedRows(weekly)
					.map(({ date }) => date)
					.sort(),
			).toEqual(["2026-03-09", "2026-03-16"]);
			expect(schedules.list("budget")[0].nextDate).toBe("2026-03-30");
			expect(
				month("2026-03", new Date("2026-03-25T12:00:00Z")).occurrences.map(
					({ dueDate, status }) => [dueDate, status],
				),
			).toEqual([
				["2026-03-02", "skipped"],
				["2026-03-09", "upcoming"],
				["2026-03-16", "upcoming"],
				["2026-03-23", "skipped"],
				["2026-03-30", "upcoming"],
			]);
		});

		it("skipping or linking the next occurrence moves nextDate past occurrences already overridden", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const row = ledgerRow({ date: "2026-03-10", amount: -299 });
			schedules.linkOccurrence("budget", weekly, "2026-03-09", row, "editor");
			schedules.skipOccurrence("budget", weekly, "2026-03-16");

			expect(schedules.skipOccurrence("budget", weekly, "2026-03-02")).toEqual({
				nextDate: "2026-03-23",
				completed: false,
			});
		});

		it("rejects dates that are not occurrences, and occurrences whose posted row is still on its date", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			for (const date of ["2026-03-04", "2026-02-03"]) {
				expect(() => schedules.skipOccurrence("budget", bill, date)).toThrow(
					expect.objectContaining({ status: 409 }),
				);
			}
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-03",
			);
			expect(() =>
				schedules.skipOccurrence("budget", bill, "2026-03-03"),
			).toThrow("Scheduled occurrence has already been posted");

			// Once its posted row is deleted, the occurrence is Missed and can be skipped.
			new TransactionService(db).delete("budget", transactionId);
			expect(month().occurrences[0]).toMatchObject({
				dueDate: "2026-03-03",
				status: "missed",
			});
			schedules.skipOccurrence("budget", bill, "2026-03-03");
			expect(month().occurrences[0]).toMatchObject({
				dueDate: "2026-03-03",
				status: "skipped",
			});
		});

		describe("a stale recorded date on or after nextDate", () => {
			const NOT_AN_OCCURRENCE =
				"That date is not an occurrence of this schedule. Refresh and try again.";

			function occurrenceRows(scheduleId: string) {
				return db
					.select()
					.from(schema.scheduledTransactionOccurrence)
					.where(
						eq(
							schema.scheduledTransactionOccurrence.scheduledTransactionId,
							scheduleId,
						),
					)
					.orderBy(schema.scheduledTransactionOccurrence.occurrenceDate)
					.all();
			}

			/** Anchored on the 15th, edited onto the 20th: 05-15 is off the schedule. */
			function staleSkipExample() {
				const bill = schedule({ nextDate: "2026-03-15" });
				const held = ledgerRow({ date: "2026-03-15", amount: -299 });
				schedules.linkOccurrence("budget", bill, "2026-03-15", held, "editor");
				schedules.skipOccurrence("budget", bill, "2026-05-15");
				schedules.update("budget", bill, {
					nextDate: "2026-04-20",
					expectedNextDate: "2026-04-15",
				});
				return { bill, held };
			}

			/** Entered early on 05-03, then an edit moves nextDate onto the 20th. */
			function stalePostedExample() {
				const bill = schedule({ nextDate: "2026-03-03" });
				const { transactionId } = schedules.postOccurrence(
					"budget",
					bill,
					"2026-05-03",
				);
				schedules.update("budget", bill, {
					nextDate: "2026-03-20",
					expectedNextDate: "2026-03-03",
				});
				return { bill, transactionId };
			}

			it("worked example: Link to a stale Skip's date is refused and the live Link keeps its transaction", () => {
				const { bill, held } = staleSkipExample();
				const before = occurrenceRows(bill);
				expect(before.map(({ occurrenceDate }) => occurrenceDate)).toEqual([
					"2026-03-15",
					"2026-05-15",
				]);

				expect(() =>
					schedules.linkOccurrence(
						"budget",
						bill,
						"2026-05-15",
						held,
						"editor",
					),
				).toThrow(
					expect.objectContaining({ status: 409, message: NOT_AN_OCCURRENCE }),
				);

				expect(occurrenceRows(bill)).toEqual(before);
				expect(occurrenceRows(bill)[0]).toMatchObject({
					occurrenceDate: "2026-03-15",
					status: "linked",
					linkedTransactionId: held,
				});
				expect(schedules.list("budget")[0].nextDate).toBe("2026-04-20");
			});

			it("refuses a Skip on a stale Skip's date, writing nothing", () => {
				const { bill } = staleSkipExample();
				const before = occurrenceRows(bill);

				expect(() =>
					schedules.skipOccurrence("budget", bill, "2026-05-15"),
				).toThrow(
					expect.objectContaining({ status: 409, message: NOT_AN_OCCURRENCE }),
				);

				expect(occurrenceRows(bill)).toEqual(before);
			});

			it("refuses Skip and Link on a stale Link's date", () => {
				const bill = schedule({ nextDate: "2026-03-03" });
				const row = ledgerRow({ date: "2026-05-03", amount: -299 });
				schedules.linkOccurrence("budget", bill, "2026-05-03", row, "editor");
				schedules.update("budget", bill, {
					nextDate: "2026-03-20",
					expectedNextDate: "2026-03-03",
				});
				const before = occurrenceRows(bill);

				expect(() =>
					schedules.skipOccurrence("budget", bill, "2026-05-03"),
				).toThrow(
					expect.objectContaining({ status: 409, message: NOT_AN_OCCURRENCE }),
				);
				expect(() =>
					schedules.linkOccurrence("budget", bill, "2026-05-03", row, "editor"),
				).toThrow(
					expect.objectContaining({ status: 409, message: NOT_AN_OCCURRENCE }),
				);
				expect(occurrenceRows(bill)).toEqual(before);
			});

			it("refuses Skip and Link on a stale posted record whose ledger row is gone", () => {
				const { bill, transactionId } = stalePostedExample();
				new TransactionService(db).delete("budget", transactionId);
				const row = ledgerRow({ date: "2026-03-20", amount: -299 });
				const before = occurrenceRows(bill);

				expect(() =>
					schedules.skipOccurrence("budget", bill, "2026-05-03"),
				).toThrow(
					expect.objectContaining({ status: 409, message: NOT_AN_OCCURRENCE }),
				);
				expect(() =>
					schedules.linkOccurrence("budget", bill, "2026-05-03", row, "editor"),
				).toThrow(
					expect.objectContaining({ status: 409, message: NOT_AN_OCCURRENCE }),
				);
				expect(occurrenceRows(bill)).toEqual(before);
			});

			it("reports a stale posted record with a live ledger row as already posted for Enter Now, Skip and Link", () => {
				const { bill, transactionId } = stalePostedExample();
				const row = ledgerRow({ date: "2026-03-20", amount: -299 });
				const before = occurrenceRows(bill);
				const rows = postedRows(bill);
				const posted = expect.objectContaining({
					status: 409,
					message: "Scheduled occurrence has already been posted",
				});

				expect(() =>
					schedules.postOccurrence("budget", bill, "2026-05-03"),
				).toThrow(posted);
				expect(() =>
					schedules.skipOccurrence("budget", bill, "2026-05-03"),
				).toThrow(posted);
				expect(() =>
					schedules.linkOccurrence("budget", bill, "2026-05-03", row, "editor"),
				).toThrow(posted);

				expect(occurrenceRows(bill)).toEqual(before);
				expect(postedRows(bill)).toEqual(rows);
				expect(rows.map(({ id }) => id)).toEqual([transactionId]);
			});

			it("still overrides recorded dates before nextDate and upcoming on-cadence dates", () => {
				const bill = schedule({ nextDate: "2026-03-03" });
				const row = ledgerRow({ date: "2026-04-04", amount: -299 });
				// On cadence, after nextDate: upcoming.
				schedules.skipOccurrence("budget", bill, "2026-05-03");
				schedules.linkOccurrence("budget", bill, "2026-04-03", row, "editor");
				// Before nextDate once it has advanced: recorded by itself.
				schedules.skipOccurrence("budget", bill, "2026-03-03");
				expect(schedules.list("budget")[0].nextDate).toBe("2026-06-03");
				schedules.skipOccurrence("budget", bill, "2026-05-03");
				expect(occurrenceRows(bill).map(({ status }) => status)).toEqual([
					"skipped",
					"linked",
					"skipped",
				]);
			});

			it("worked example: a cadence moved from the 15th to the 20th strands a live-posted and a skipped date, and Skip, Link and Enter Now agree on both", () => {
				// On the 20th, 02-20 is linked to `held`; the schedule advances to 03-20.
				const bill = schedule({ nextDate: "2026-02-20" });
				const held = ledgerRow({
					date: "2026-02-19",
					amount: -299,
					cleared: true,
				});
				schedules.linkOccurrence("budget", bill, "2026-02-20", held, "editor");
				// Briefly on the 15th: 04-15 is entered (live ledger row), 05-15 skipped.
				schedules.update("budget", bill, {
					nextDate: "2026-03-15",
					expectedNextDate: "2026-03-20",
				});
				const { transactionId } = schedules.postOccurrence(
					"budget",
					bill,
					"2026-04-15",
				);
				schedules.skipOccurrence("budget", bill, "2026-05-15");
				// Back on the 20th: both 15th records are now stranded after nextDate.
				schedules.update("budget", bill, {
					nextDate: "2026-03-20",
					expectedNextDate: "2026-03-15",
				});
				const before = occurrenceRows(bill);
				expect(before.map(({ occurrenceDate }) => occurrenceDate)).toEqual([
					"2026-02-20",
					"2026-04-15",
					"2026-05-15",
				]);
				const posted = expect.objectContaining({
					status: 409,
					message: "Scheduled occurrence has already been posted",
				});
				const notAnOccurrence = expect.objectContaining({
					status: 409,
					message: NOT_AN_OCCURRENCE,
				});

				expect(() =>
					schedules.skipOccurrence("budget", bill, "2026-05-15"),
				).toThrow(notAnOccurrence);
				expect(() =>
					schedules.linkOccurrence(
						"budget",
						bill,
						"2026-05-15",
						held,
						"editor",
					),
				).toThrow(notAnOccurrence);
				expect(() =>
					schedules.postOccurrence("budget", bill, "2026-04-15"),
				).toThrow(posted);
				expect(() =>
					schedules.skipOccurrence("budget", bill, "2026-04-15"),
				).toThrow(posted);
				expect(occurrenceRows(bill)).toEqual(before);
				expect(occurrenceRows(bill)[0]).toMatchObject({
					occurrenceDate: "2026-02-20",
					status: "linked",
					linkedTransactionId: held,
				});
				expect(postedRows(bill).map(({ id }) => id)).toEqual([transactionId]);

				// An on-cadence date with no record is still skippable, and nextDate stays.
				expect(schedules.skipOccurrence("budget", bill, "2026-04-20")).toEqual({
					nextDate: "2026-03-20",
					completed: false,
				});
			});
		});

		it("links only a visible, unscheduled transaction for the schedule's Payee that no other occurrence holds", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const other = schedule({ nextDate: "2026-03-20" });
			const taken = ledgerRow({ date: "2026-03-04", amount: -299 });
			schedules.linkOccurrence("budget", other, "2026-03-20", taken, "editor");
			const posted = schedules.postOccurrence(
				"budget",
				other,
				"2026-04-20",
			).transactionId;
			const otherPayee = ledgerRow({
				date: "2026-03-04",
				amount: -299,
				payeeId: "landlord",
			});
			const hidden = ledgerRow({
				date: "2026-03-04",
				amount: -299,
				isHidden: true,
			});
			for (const [transactionId, problem] of [
				[taken, "another occurrence's Link"],
				[posted, "posted from a Scheduled Transaction"],
				[otherPayee, "visible, ordinary transaction for this Payee"],
				[hidden, "visible, ordinary transaction for this Payee"],
			]) {
				expect(() =>
					schedules.linkOccurrence(
						"budget",
						bill,
						"2026-03-03",
						transactionId,
						"editor",
					),
				).toThrow(
					expect.objectContaining({
						status: 409,
						message: expect.stringContaining(problem),
					}),
				);
			}
			expect(() =>
				schedules.linkOccurrence(
					"budget",
					bill,
					"2026-03-03",
					"missing",
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 404 }));

			// Re-linking the same occurrence to its own row is fine.
			expect(() =>
				schedules.linkOccurrence(
					"budget",
					other,
					"2026-03-20",
					taken,
					"editor",
				),
			).not.toThrow();

			const transfer = schedules.create("budget", {
				accountId: "checking",
				transferAccountId: "savings",
				frequency: "monthly",
				nextDate: "2026-03-03",
				amount: -100,
			}).id;
			const row = ledgerRow({ date: "2026-03-03", amount: -100 });
			expect(() =>
				schedules.linkOccurrence(
					"budget",
					transfer,
					"2026-03-03",
					row,
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 400 }));
		});

		it("rejects Skip and Link from a Viewer", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const row = ledgerRow({ date: "2026-03-03", amount: -299 });
			expect(() =>
				schedules.skipOccurrence("budget", bill, "2026-03-03", "viewer"),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(() =>
				schedules.linkOccurrence("budget", bill, "2026-03-03", row, "viewer"),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(() =>
				schedules.linkCandidates("budget", bill, "2026-03-03", "viewer"),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(month().occurrences[0].resolution?.via).toBe("payee");
			expect(schedules.list("budget")[0].nextDate).toBe("2026-03-03");
		});

		it("never overrides an occurrence its posted row still resolves, even after the row is re-dated", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-03",
				"editor",
			);
			new TransactionService(db).update("budget", transactionId, {
				date: "2026-03-06",
			});

			expect(() =>
				schedules.skipOccurrence("budget", bill, "2026-03-03"),
			).toThrow("Scheduled occurrence has already been posted");
			expect(month().occurrences[0]).toMatchObject({
				dueDate: "2026-03-03",
				resolution: { transactionId, via: "schedule" },
			});
		});

		it("lets nextDate stop on an occurrence again once its linked transaction is deleted", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const row = ledgerRow({ date: "2026-03-10", amount: -299 });
			schedules.linkOccurrence("budget", weekly, "2026-03-09", row, "editor");
			new TransactionService(db).delete("budget", row);

			expect(schedules.skipOccurrence("budget", weekly, "2026-03-02")).toEqual({
				nextDate: "2026-03-09",
				completed: false,
			});
		});

		it("posts an occurrence whose linked transaction was deleted, by hand or by auto-post catch-up", () => {
			for (const autoPost of [false, true]) {
				const weekly = schedule({
					frequency: "weekly",
					nextDate: "2026-03-02",
					autoPost,
				});
				const row = ledgerRow({ date: "2026-03-10", amount: -299 });
				schedules.linkOccurrence("budget", weekly, "2026-03-09", row, "editor");
				new TransactionService(db).delete("budget", row);
				schedules.skipOccurrence("budget", weekly, "2026-03-02");

				if (autoPost) {
					schedules.catchUp("budget", new Date("2026-03-10T12:00:00Z"));
				} else {
					expect(
						schedules.postOccurrence("budget", weekly, "2026-03-09"),
					).toMatchObject({ nextDate: "2026-03-16" });
				}
				expect(postedRows(weekly).map(({ date }) => date)).toEqual([
					"2026-03-09",
				]);
				expect(
					month("2026-03", new Date("2026-03-10T12:00:00Z"))
						.occurrences.filter(({ scheduleId }) => scheduleId === weekly)
						.slice(0, 2)
						.map(({ dueDate, resolution }) => [dueDate, resolution?.via]),
				).toEqual([
					["2026-03-02", undefined],
					["2026-03-09", "schedule"],
				]);
				// Posted now: it can't be posted, skipped or linked again.
				expect(() =>
					schedules.skipOccurrence("budget", weekly, "2026-03-09"),
				).toThrow("Scheduled occurrence has already been posted");
			}
		});

		it("lets nextDate stop on an occurrence whose linked transaction is hidden, whether skipping or linking the occurrence before it", () => {
			for (const overrideFirst of ["skip", "link"] as const) {
				const weekly = schedule({
					frequency: "weekly",
					nextDate: "2026-03-02",
				});
				const row = ledgerRow({ date: "2026-03-10", amount: -299 });
				schedules.linkOccurrence("budget", weekly, "2026-03-09", row, "editor");
				new TransactionService(db).update("budget", row, { isHidden: true });

				const result =
					overrideFirst === "skip"
						? schedules.skipOccurrence("budget", weekly, "2026-03-02")
						: schedules.linkOccurrence(
								"budget",
								weekly,
								"2026-03-02",
								ledgerRow({ date: "2026-03-02", amount: -299 }),
								"editor",
							);
				expect(result).toEqual({
					nextDate: "2026-03-09",
					completed: false,
				});
			}
		});

		it.each(["hand-next", "hand-ahead", "auto-post"] as const)(
			"posts an occurrence whose linked transaction is hidden (%s), and unhiding afterwards keeps the posted resolution",
			(mode) => {
				const weekly = schedule({
					frequency: "weekly",
					nextDate: "2026-03-02",
					autoPost: mode === "auto-post",
				});
				const row = ledgerRow({
					date: "2026-03-10",
					amount: -299,
					cleared: true,
				});
				schedules.linkOccurrence("budget", weekly, "2026-03-09", row, "editor");
				new TransactionService(db).update("budget", row, { isHidden: true });

				if (mode === "hand-ahead") {
					expect(
						schedules.postOccurrence("budget", weekly, "2026-03-09"),
					).toMatchObject({ nextDate: "2026-03-02", completed: false });
				} else {
					schedules.skipOccurrence("budget", weekly, "2026-03-02");
					if (mode === "auto-post") {
						schedules.catchUp("budget", new Date("2026-03-10T12:00:00Z"));
					} else {
						expect(
							schedules.postOccurrence("budget", weekly, "2026-03-09"),
						).toMatchObject({ nextDate: "2026-03-16" });
					}
				}
				expect(postedRows(weekly).map(({ date }) => date)).toEqual([
					"2026-03-09",
				]);

				// Unhiding the old row does not revive the posted-over Link.
				new TransactionService(db).update("budget", row, { isHidden: false });
				expect(
					month("2026-03", new Date("2026-03-10T12:00:00Z")).occurrences.find(
						({ scheduleId, dueDate }) =>
							scheduleId === weekly && dueDate === "2026-03-09",
					),
				).toMatchObject({
					override: null,
					resolution: { via: "schedule" },
				});
			},
		);

		it("posts a skipped occurrence an edit makes the next one by hand, but auto-post leaves it skipped", () => {
			for (const autoPost of [false, true]) {
				const weekly = schedule({
					frequency: "weekly",
					nextDate: "2026-03-02",
					autoPost,
				});
				schedules.skipOccurrence("budget", weekly, "2026-03-09");
				schedules.update("budget", weekly, {
					nextDate: "2026-03-09",
					expectedNextDate: "2026-03-02",
				});

				if (autoPost) {
					schedules.catchUp("budget", new Date("2026-03-17T12:00:00Z"));
					expect(postedRows(weekly).map(({ date }) => date)).toEqual([
						"2026-03-16",
					]);
					expect(
						schedules.list("budget").find(({ id }) => id === weekly)?.nextDate,
					).toBe("2026-03-23");
				} else {
					schedules.postOccurrence("budget", weekly, "2026-03-09");
					expect(postedRows(weekly).map(({ date }) => date)).toEqual([
						"2026-03-09",
					]);
					expect(
						month().occurrences.find(
							({ scheduleId, dueDate }) =>
								scheduleId === weekly && dueDate === "2026-03-09",
						),
					).toMatchObject({
						status: "paid_as_expected",
						resolution: { via: "schedule" },
					});
				}
			}
		});

		it("refuses to post an occurrence a live Link already pays, changing nothing", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const row = ledgerRow({ date: "2026-03-09", amount: -299 });
			schedules.linkOccurrence("budget", weekly, "2026-03-09", row, "editor");
			schedules.update("budget", weekly, {
				nextDate: "2026-03-09",
				expectedNextDate: "2026-03-02",
			});

			expect(() =>
				schedules.postOccurrence("budget", weekly, "2026-03-09"),
			).toThrow(
				expect.objectContaining({
					status: 409,
					message: "Scheduled occurrence is already linked to a transaction",
				}),
			);

			expect(postedRows(weekly)).toEqual([]);
			expect(
				schedules.list("budget").find(({ id }) => id === weekly)?.nextDate,
			).toBe("2026-03-09");
			expect(
				db
					.select()
					.from(schema.scheduledTransactionOccurrence)
					.where(
						eq(
							schema.scheduledTransactionOccurrence.scheduledTransactionId,
							weekly,
						),
					)
					.all(),
			).toMatchObject([
				{
					occurrenceDate: "2026-03-09",
					status: "linked",
					linkedTransactionId: row,
				},
			]);
			expect(
				month().occurrences.find(({ dueDate }) => dueDate === "2026-03-09"),
			).toMatchObject({ resolution: { transactionId: row, via: "link" } });
		});

		it("skipping an occurrence a Payee row paid frees the row for the other open occurrence", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const row = ledgerRow({ date: "2026-03-09", amount: -299 });
			const via = (dueDate: string) =>
				month().occurrences.find(
					(occurrence) => occurrence.dueDate === dueDate,
				);
			expect(via("2026-03-09")?.resolution).toMatchObject({
				transactionId: row,
				via: "payee",
			});

			schedules.skipOccurrence("budget", weekly, "2026-03-09");

			expect(via("2026-03-09")).toMatchObject({
				status: "skipped",
				resolution: null,
			});
			expect(via("2026-03-02")?.resolution).toMatchObject({
				transactionId: row,
				via: "payee",
			});
			expect(via("2026-03-16")?.resolution).toBeNull();
		});

		it.each(["paused", "ended"] as const)(
			"keeps a Skip visible when its schedule is %s, without the unrecorded occurrences",
			(status) => {
				const weekly = schedule({
					frequency: "weekly",
					nextDate: "2026-03-02",
				});
				schedules.skipOccurrence("budget", weekly, "2026-03-09");
				schedules.update("budget", weekly, { status });

				expect(
					month().occurrences.map(({ dueDate, status: shown }) => [
						dueDate,
						shown,
					]),
				).toEqual([["2026-03-09", "skipped"]]);
			},
		);

		it("lets a transaction held only by a stale Link be linked again", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const other = schedule({ nextDate: "2026-03-25" });
			const row = ledgerRow({ date: "2026-03-22", amount: -299 });
			schedules.linkOccurrence("budget", bill, "2026-04-03", row, "editor");
			expect(
				schedules
					.linkCandidates("budget", other, "2026-03-25", "editor")
					.map(({ transactionId }) => transactionId),
			).toEqual([]);

			schedules.update("budget", bill, {
				nextDate: "2026-03-20",
				expectedNextDate: "2026-03-03",
			});
			expect(
				schedules
					.linkCandidates("budget", other, "2026-03-25", "editor")
					.map(({ transactionId }) => transactionId),
			).toEqual([row]);
			schedules.linkOccurrence("budget", other, "2026-03-25", row, "editor");

			// Editing the cadence back revives no second claim on the row.
			schedules.update("budget", bill, {
				nextDate: "2026-03-03",
				expectedNextDate: "2026-03-20",
			});
			expect(
				month("2026-04").occurrences.find(
					({ scheduleId }) => scheduleId === bill,
				),
			).toMatchObject({ dueDate: "2026-04-03", resolution: null });
			expect(
				month().occurrences.find(({ scheduleId }) => scheduleId === other),
			).toMatchObject({ resolution: { transactionId: row, via: "link" } });
		});

		it("drops future Skips and Links that a cadence edit leaves off the schedule, freeing the linked row", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const row = ledgerRow({
				date: "2026-03-20",
				amount: -299,
				cleared: true,
			});
			schedules.linkOccurrence("budget", bill, "2026-04-03", row, "editor");
			schedules.skipOccurrence("budget", bill, "2026-05-03");

			schedules.update("budget", bill, {
				nextDate: "2026-03-20",
				expectedNextDate: "2026-03-03",
			});

			expect(month("2026-04").occurrences).toMatchObject([
				{ dueDate: "2026-04-20", status: "upcoming", resolution: null },
			]);
			expect(month("2026-05").occurrences).toMatchObject([
				{ dueDate: "2026-05-20", status: "upcoming" },
			]);
			expect(month().occurrences).toMatchObject([
				{
					dueDate: "2026-03-20",
					resolution: { transactionId: row, via: "payee" },
				},
			]);
		});

		it("offers same-Payee Link candidates nearest the due date first", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const other = schedule({ nextDate: "2026-03-25" });
			const near = ledgerRow({ date: "2026-03-04", amount: -299 });
			const before = ledgerRow({ date: "2026-02-20", amount: -500 });
			const taken = ledgerRow({ date: "2026-03-03", amount: -299 });
			schedules.linkOccurrence("budget", other, "2026-03-25", taken, "editor");
			ledgerRow({ date: "2026-03-03", amount: -299, payeeId: "landlord" });
			ledgerRow({ date: "2026-04-10", amount: -299 });

			expect(
				schedules
					.linkCandidates("budget", bill, "2026-03-03", "editor")
					.map(({ transactionId }) => transactionId),
			).toEqual([near, before]);
			expect(
				schedules.linkCandidates("budget", bill, "2026-03-03", "editor")[0],
			).toEqual({
				transactionId: near,
				accountId: "checking",
				accountName: "Checking",
				date: "2026-03-04",
				amount: -299,
				memo: null,
				cleared: false,
				reviewStatus: "reviewed",
			});
			expect(() =>
				schedules.linkCandidates("other", bill, "2026-03-03", "editor"),
			).toThrow("Schedule not found");
		});
	});

	describe("Enter Now on any occurrence", () => {
		it("enters a Missed past occurrence on its own date without moving nextDate", () => {
			const rent = schedule({
				payeeId: "landlord",
				nextDate: "2026-02-20",
				amount: -5_500,
			});
			const first = schedules.postOccurrence("budget", rent, "2026-02-20");
			expect(first.nextDate).toBe("2026-03-20");
			// The posted row is gone, so last month's occurrence is Missed again.
			new TransactionService(db).delete("budget", first.transactionId);
			expect(month("2026-02").occurrences[0]).toMatchObject({
				dueDate: "2026-02-20",
				status: "missed",
			});

			const result = schedules.postOccurrence(
				"budget",
				rent,
				"2026-02-20",
				"editor",
			);

			expect(result).toMatchObject({
				nextDate: "2026-03-20",
				completed: false,
			});
			expect(postedRows(rent)).toMatchObject([
				{
					id: result.transactionId,
					date: "2026-02-20",
					amount: -5_500,
					payeeId: "landlord",
					reviewStatus: "reviewed",
				},
			]);
			expect(month("2026-02").occurrences).toMatchObject([
				{
					dueDate: "2026-02-20",
					status: "paid_as_expected",
					resolution: { transactionId: result.transactionId, via: "schedule" },
				},
			]);
			expect(month("2026-03").occurrences).toMatchObject([
				{ dueDate: "2026-03-20", status: "upcoming", resolution: null },
			]);
			expect(schedules.list("budget")[0].nextDate).toBe("2026-03-20");
		});

		it.each([
			["its account", "checking", {}],
			["its transfer destination", "savings", { transferAccountId: "savings" }],
			[
				"a split's transfer destination",
				"savings",
				{
					splits: [
						{ amount: -199 },
						{ amount: -100, transferAccountId: "savings" },
					],
				},
			],
		])("cannot post an occurrence once %s is closed", (_, closed, input) => {
			const id = schedule(input);
			const offered = () => month().occurrences.map(canEnterOccurrence);
			expect(offered()).toEqual([true]);

			db.update(schema.financialAccount)
				.set({ closed: true })
				.where(eq(schema.financialAccount.id, closed))
				.run();

			expect(offered()).toEqual([false]);
			expect(month().occurrences).toMatchObject([
				{ scheduleId: id, status: "missed", cannotPost: true },
			]);
			expect(() =>
				schedules.postOccurrence("budget", id, "2026-03-03"),
			).toThrow(/account is closed/i);
		});

		it.each([
			["the schedule", { transferAccountId: "brokerage", payeeId: null }],
			[
				"a split line",
				{
					payeeId: null,
					splits: [
						{ amount: -199 },
						{ amount: -100, transferAccountId: "brokerage" },
					],
				},
			],
		])(
			"cannot post a cross-boundary transfer once %s loses its Category",
			(_, input) => {
				trackingAccount();
				const categoryId = spendingCategory();
				const id = schedule(
					"splits" in input
						? {
								...input,
								splits: input.splits.map((split) => ({ ...split, categoryId })),
							}
						: { ...input, categoryId },
				);
				const offered = () => month().occurrences.map(canEnterOccurrence);
				expect(offered()).toEqual([true]);

				new CategoryService(db).deleteCategory("budget", categoryId);

				expect(offered()).toEqual([false]);
				expect(month().occurrences).toMatchObject([
					{ scheduleId: id, status: "missed", needsCategory: true },
				]);
				expect(() =>
					schedules.postOccurrence("budget", id, "2026-03-03"),
				).toThrow(/require a category/i);
			},
		);

		it("still offers a cross-boundary transfer without a Category in Forecast Mode", () => {
			trackingAccount();
			db.update(schema.budget)
				.set({ mode: "forecast" })
				.where(eq(schema.budget.id, "budget"))
				.run();
			schedule({ transferAccountId: "brokerage", payeeId: null });
			schedule({
				payeeId: null,
				splits: [{ amount: -299, transferAccountId: "brokerage" }],
			});

			expect(month().occurrences.map(canEnterOccurrence)).toEqual([true, true]);
		});

		it("still offers occurrences that need no Category", () => {
			trackingAccount();
			// Between two Budget Accounts, and not a transfer at all.
			schedule({ transferAccountId: "savings", payeeId: null });
			schedule({
				payeeId: null,
				splits: [
					{ amount: -199 },
					{ amount: -100, transferAccountId: "savings" },
				],
			});
			schedule({});

			expect(month().occurrences.map(canEnterOccurrence)).toEqual([
				true,
				true,
				true,
			]);
		});

		it("rejects a second Enter Now on the same occurrence and creates no duplicate", () => {
			const rent = schedule({ nextDate: "2026-03-03" });
			schedules.postOccurrence("budget", rent, "2026-03-03");
			schedules.postOccurrence("budget", rent, "2026-04-03");

			for (const date of ["2026-03-03", "2026-04-03"]) {
				expect(() => schedules.postOccurrence("budget", rent, date)).toThrow(
					expect.objectContaining({
						status: 409,
						message: "Scheduled occurrence has already been posted",
					}),
				);
			}
			expect(postedRows(rent)).toHaveLength(2);
		});

		it("is unavailable on a skipped or linked occurrence", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const row = ledgerRow({ date: "2026-03-16", amount: -299 });
			schedules.skipOccurrence("budget", weekly, "2026-03-09");
			schedules.linkOccurrence("budget", weekly, "2026-03-16", row, "editor");

			for (const date of ["2026-03-09", "2026-03-16"]) {
				expect(() => schedules.postOccurrence("budget", weekly, date)).toThrow(
					expect.objectContaining({ status: 409 }),
				);
			}
			expect(postedRows(weekly)).toEqual([]);
		});

		it("rejects an occurrence already resolved via Payee or Transaction Match and writes nothing", () => {
			const payeeBill = schedule({
				payeeId: "apple",
				nextDate: "2026-03-20",
				amount: -299,
			});
			const payeeRow = ledgerRow({
				payeeId: "apple",
				date: "2026-03-19",
				amount: -299,
				cleared: true,
			});

			const matchedBill = schedule({
				payeeId: "employer",
				nextDate: "2026-03-10",
				amount: -500,
			});
			const matchedRow = ledgerRow({
				payeeId: "employer",
				date: "2026-03-12",
				amount: -500,
				cleared: true,
				reviewStatus: "needs_review",
				matchState: "matched",
				externalTransactionId: "ext-employer-1",
			});

			expect(
				month("2026-03").occurrences.map(
					({ scheduleId, dueDate, status, resolution }) => [
						scheduleId,
						dueDate,
						status,
						resolution?.transactionId,
						resolution?.via,
					],
				),
			).toEqual([
				[
					matchedBill,
					"2026-03-10",
					"paid_as_expected",
					matchedRow,
					"transaction_match",
				],
				[payeeBill, "2026-03-20", "paid_as_expected", payeeRow, "payee"],
			]);

			for (const [id, date] of [
				[payeeBill, "2026-03-20"],
				[matchedBill, "2026-03-10"],
			] as const) {
				expect(() => schedules.postOccurrence("budget", id, date)).toThrow(
					expect.objectContaining({
						status: 409,
						message:
							"Scheduled occurrence is already paid by a transaction. Refresh and try again.",
					}),
				);
			}

			expect(
				new TransactionService(db)
					.list("budget")
					.transactions.map(({ id }) => id)
					.sort(),
			).toEqual([matchedRow, payeeRow].sort());
			expect(
				schedules.list("budget").map(({ id, nextDate }) => [id, nextDate]),
			).toEqual([
				[matchedBill, "2026-03-10"],
				[payeeBill, "2026-03-20"],
			]);
			expect(
				db.select().from(schema.scheduledTransactionOccurrence).all(),
			).toEqual([]);
		});

		it("uses global matching so a Payee row claimed by another occurrence or schedule still lets an unresolved occurrence be entered", () => {
			// Same-schedule competition: 2026-03-08 lies 7 days from both Mar 1 and Mar 15,
			// so global matching claims it for Mar 1 and leaves Mar 15 enterable.
			const biweekly = schedule({
				payeeId: "landlord",
				frequency: "biweekly",
				nextDate: "2026-03-01",
				amount: -4_000,
			});
			ledgerRow({
				payeeId: "landlord",
				date: "2026-03-08",
				amount: -4_000,
				cleared: true,
			});

			expect(() =>
				schedules.postOccurrence("budget", biweekly, "2026-03-01"),
			).toThrow(
				expect.objectContaining({
					status: 409,
					message:
						"Scheduled occurrence is already paid by a transaction. Refresh and try again.",
				}),
			);
			const enteredBiweekly = schedules.postOccurrence(
				"budget",
				biweekly,
				"2026-03-15",
			);
			expect(enteredBiweekly).toMatchObject({
				nextDate: "2026-03-01",
				completed: false,
			});
			expect(postedRows(biweekly).map(({ date }) => date)).toEqual([
				"2026-03-15",
			]);

			// Cross-schedule competition: exact-amount schedule claims the -299 row,
			// leaving the -999 schedule on the same Payee and date enterable.
			const exact = schedule({
				payeeId: "apple",
				nextDate: "2026-03-10",
				amount: -299,
			});
			const larger = schedule({
				payeeId: "apple",
				nextDate: "2026-03-10",
				amount: -999,
			});
			ledgerRow({
				payeeId: "apple",
				date: "2026-03-10",
				amount: -299,
				cleared: true,
			});

			expect(() =>
				schedules.postOccurrence("budget", exact, "2026-03-10"),
			).toThrow(expect.objectContaining({ status: 409 }));
			expect(
				schedules.postOccurrence("budget", larger, "2026-03-10"),
			).toMatchObject({ nextDate: "2026-04-10", completed: false });
			expect(postedRows(exact)).toEqual([]);
			expect(
				postedRows(larger).map(({ date, amount }) => [date, amount]),
			).toEqual([["2026-03-10", -999]]);
		});

		it("rejects Enter Now on a past orphaned occurrence once a Payee row pays it, keeping scheduled_transaction_occurrence unchanged", () => {
			const rent = schedule({
				payeeId: "landlord",
				nextDate: "2026-02-20",
				amount: -5_500,
			});
			const first = schedules.postOccurrence("budget", rent, "2026-02-20");
			new TransactionService(db).delete("budget", first.transactionId);
			const beforeOccurrences = db
				.select()
				.from(schema.scheduledTransactionOccurrence)
				.all();

			const bankRow = ledgerRow({
				payeeId: "landlord",
				date: "2026-02-19",
				amount: -5_500,
				cleared: true,
			});
			expect(month("2026-02").occurrences).toMatchObject([
				{
					dueDate: "2026-02-20",
					status: "paid_as_expected",
					resolution: { transactionId: bankRow, via: "payee" },
				},
			]);

			expect(() =>
				schedules.postOccurrence("budget", rent, "2026-02-20"),
			).toThrow(
				expect.objectContaining({
					status: 409,
					message:
						"Scheduled occurrence is already paid by a transaction. Refresh and try again.",
				}),
			);
			expect(postedRows(rent)).toEqual([]);
			expect(schedules.list("budget")[0].nextDate).toBe("2026-03-20");
			expect(
				db.select().from(schema.scheduledTransactionOccurrence).all(),
			).toEqual(beforeOccurrences);
		});

		it("rejects dates that are not occurrences of the schedule", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			for (const date of ["2026-03-04", "2026-02-03"]) {
				expect(() => schedules.postOccurrence("budget", bill, date)).toThrow(
					expect.objectContaining({ status: 409 }),
				);
			}
			expect(postedRows(bill)).toEqual([]);
		});

		it("rejects a recorded date a cadence edit left off the schedule and drops its orphaned ghost row from the Recurring view", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const kept = schedules.postOccurrence("budget", weekly, "2026-03-09");
			const deleted = schedules.postOccurrence("budget", weekly, "2026-03-16");
			new TransactionService(db).delete("budget", deleted.transactionId);
			schedules.update("budget", weekly, { frequency: "monthly" });

			expect(() =>
				schedules.postOccurrence("budget", weekly, "2026-03-16"),
			).toThrow(expect.objectContaining({ status: 409 }));
			expect(
				month("2026-03", new Date("2026-03-01T12:00:00Z")).occurrences,
			).toMatchObject([
				{ dueDate: "2026-03-02", status: "upcoming", resolution: null },
				{
					dueDate: "2026-03-09",
					status: "paid_as_expected",
					resolution: { transactionId: kept.transactionId, via: "schedule" },
				},
			]);
			expect(postedRows(weekly).map(({ id }) => id)).toEqual([
				kept.transactionId,
			]);
		});

		it("auto-post catch-up reclaims and posts an early-entered occurrence whose ledger row was deleted", () => {
			// Case 1: nextDate lands on the orphaned date before catch-up.
			const skippedFirst = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				autoPost: true,
			});
			const early = schedules.postOccurrence(
				"budget",
				skippedFirst,
				"2026-03-09",
			);
			new TransactionService(db).delete("budget", early.transactionId);
			expect(
				schedules.skipOccurrence("budget", skippedFirst, "2026-03-02"),
			).toEqual({ nextDate: "2026-03-09", completed: false });

			schedules.catchUp("budget", new Date("2026-03-10T12:00:00Z"));

			expect(
				postedRows(skippedFirst).map(({ date, reviewStatus }) => [
					date,
					reviewStatus,
				]),
			).toEqual([["2026-03-09", "needs_review"]]);
			expect(
				schedules.list("budget").find(({ id }) => id === skippedFirst)
					?.nextDate,
			).toBe("2026-03-16");

			// Case 2: catch-up advances through nextDate onto the orphaned occurrence in one pass.
			const direct = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				autoPost: true,
			});
			const earlyDirect = schedules.postOccurrence(
				"budget",
				direct,
				"2026-03-09",
			);
			new TransactionService(db).delete("budget", earlyDirect.transactionId);

			schedules.catchUp("budget", new Date("2026-03-10T12:00:00Z"));

			expect(
				postedRows(direct)
					.map(({ date, reviewStatus }) => [date, reviewStatus])
					.sort(),
			).toEqual([
				["2026-03-02", "needs_review"],
				["2026-03-09", "needs_review"],
			]);
			expect(
				schedules.list("budget").find(({ id }) => id === direct)?.nextDate,
			).toBe("2026-03-16");
		});

		it("enters a later occurrence early, and nextDate then steps over it", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const nextDate = () => schedules.list("budget")[0].nextDate;

			expect(
				schedules.postOccurrence("budget", weekly, "2026-03-16"),
			).toMatchObject({ nextDate: "2026-03-02", completed: false });
			expect(nextDate()).toBe("2026-03-02");
			expect(
				schedules.postOccurrence("budget", weekly, "2026-03-02"),
			).toMatchObject({ nextDate: "2026-03-09" });
			expect(
				schedules.postOccurrence("budget", weekly, "2026-03-09"),
			).toMatchObject({ nextDate: "2026-03-23" });
			expect(
				postedRows(weekly)
					.map(({ date }) => date)
					.sort(),
			).toEqual(["2026-03-02", "2026-03-09", "2026-03-16"]);
		});

		it("rejects a Viewer and a paused schedule", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			expect(() =>
				schedules.postOccurrence("budget", bill, "2026-03-03", "viewer"),
			).toThrow(expect.objectContaining({ status: 403 }));

			schedules.update("budget", bill, { status: "paused" });
			expect(() =>
				schedules.postOccurrence("budget", bill, "2026-03-03"),
			).toThrow(expect.objectContaining({ status: 409 }));
			expect(postedRows(bill)).toEqual([]);
		});
	});

	describe("undoing a Skip or Link", () => {
		const LATER = new Date("2026-03-20T12:00:00Z");

		function statuses(now = LATER) {
			return month("2026-03", now).occurrences.map(
				({ dueDate, status, override }) => [dueDate, status, override],
			);
		}

		function nextDateOf(id: string) {
			return schedules.list("budget").find((row) => row.id === id)?.nextDate;
		}

		it("Undo skip on a future occurrence restores its automatic status and keeps nextDate", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			schedules.skipOccurrence("budget", weekly, "2026-03-23", "editor");
			expect(statuses(NOW)).toContainEqual([
				"2026-03-23",
				"skipped",
				"skipped",
			]);

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-23",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-02", completed: false });

			expect(statuses(NOW)).toContainEqual(["2026-03-23", "upcoming", null]);
			expect(nextDateOf(weekly)).toBe("2026-03-02");
		});

		it("Unlink frees the linked transaction to resolve an occurrence automatically again (#194 worked example)", () => {
			const biweekly = schedule({
				frequency: "biweekly",
				nextDate: "2026-03-01",
				amount: -4_000,
			});
			const row = ledgerRow({
				date: "2026-03-08",
				amount: -4_000,
				cleared: true,
			});
			schedules.linkOccurrence("budget", biweekly, "2026-03-15", row, "editor");
			expect(statuses()).toEqual([
				["2026-03-01", "missed", null],
				["2026-03-15", "paid_as_expected", "linked"],
				["2026-03-29", "upcoming", null],
			]);

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					biweekly,
					"2026-03-15",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-01", completed: false });

			expect(statuses()).toEqual([
				["2026-03-01", "paid_as_expected", null],
				["2026-03-15", "missed", null],
				["2026-03-29", "upcoming", null],
			]);
			expect(nextDateOf(biweekly)).toBe("2026-03-01");
		});

		it("Unlink works on a Link whose transaction was deleted", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const row = ledgerRow({ date: "2026-03-04", amount: -299 });
			schedules.linkOccurrence("budget", bill, "2026-03-03", row, "editor");
			new TransactionService(db).delete("budget", row);
			expect(statuses(NOW)).toEqual([["2026-03-03", "missed", "linked"]]);

			schedules.undoOccurrenceOverride("budget", bill, "2026-03-03", "editor");

			expect(statuses(NOW)).toEqual([["2026-03-03", "missed", null]]);
		});

		it("undoing a Skip of the next occurrence moves nextDate back; posting it advances nextDate to where the Skip left it", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			schedules.skipOccurrence("budget", weekly, "2026-03-09", "editor");
			expect(
				schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor"),
			).toEqual({ nextDate: "2026-03-16", completed: false });

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-02", completed: false });
			expect(nextDateOf(weekly)).toBe("2026-03-02");
			expect(statuses(NOW)[0]).toEqual(["2026-03-02", "missed", null]);

			expect(
				schedules.postOccurrence("budget", weekly, "2026-03-02", "editor"),
			).toMatchObject({ nextDate: "2026-03-16", completed: false });
			expect(postedRows(weekly).map(({ date }) => date)).toEqual([
				"2026-03-02",
			]);
		});

		it("unlinking the occurrence before nextDate makes it the next occurrence again", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const row = ledgerRow({ date: "2026-03-03", amount: -299 });
			schedules.linkOccurrence("budget", weekly, "2026-03-02", row, "editor");
			expect(nextDateOf(weekly)).toBe("2026-03-09");

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-02", completed: false });
			// It can be linked again.
			expect(
				schedules.linkOccurrence("budget", weekly, "2026-03-02", row, "editor"),
			).toEqual({ nextDate: "2026-03-09", completed: false });
		});

		it("re-skipping an undone occurrence steps nextDate over a later occurrence already posted", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
			schedules.postOccurrence("budget", weekly, "2026-03-09", "editor");
			expect(nextDateOf(weekly)).toBe("2026-03-16");

			schedules.undoOccurrenceOverride(
				"budget",
				weekly,
				"2026-03-02",
				"editor",
			);
			expect(nextDateOf(weekly)).toBe("2026-03-02");

			expect(
				schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor"),
			).toEqual({ nextDate: "2026-03-16", completed: false });
			expect(postedRows(weekly).map(({ date }) => date)).toEqual([
				"2026-03-09",
			]);
		});

		it("auto-post catch-up after undoing a past Skip posts that occurrence once and nothing already recorded", () => {
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				autoPost: true,
			});
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
			schedules.skipOccurrence("budget", weekly, "2026-03-16", "editor");
			schedules.catchUp("budget", new Date("2026-03-10T12:00:00Z"));
			expect(postedRows(weekly).map(({ date }) => date)).toEqual([
				"2026-03-09",
			]);
			expect(nextDateOf(weekly)).toBe("2026-03-23");

			schedules.undoOccurrenceOverride(
				"budget",
				weekly,
				"2026-03-02",
				"editor",
			);
			schedules.catchUp("budget", new Date("2026-03-20T12:00:00Z"));

			expect(
				postedRows(weekly)
					.map(({ date, reviewStatus }) => [date, reviewStatus])
					.sort(),
			).toEqual([
				["2026-03-02", "needs_review"],
				["2026-03-09", "needs_review"],
			]);
			expect(nextDateOf(weekly)).toBe("2026-03-23");
		});

		it("rejects undo with 409 when there is no Skip or Link, keeping a posted occurrence", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			schedules.postOccurrence("budget", weekly, "2026-03-02", "editor");
			for (const date of ["2026-03-02", "2026-03-09", "2026-03-04"]) {
				expect(() =>
					schedules.undoOccurrenceOverride("budget", weekly, date, "editor"),
				).toThrow(expect.objectContaining({ status: 409 }));
			}
			expect(postedRows(weekly).map(({ date }) => date)).toEqual([
				"2026-03-02",
			]);
			expect(statuses(NOW)[0]).toEqual([
				"2026-03-02",
				"paid_as_expected",
				null,
			]);
			expect(nextDateOf(weekly)).toBe("2026-03-09");
		});

		it("rejects undo with 409 on a schedule that isn't Active, keeping its Skip", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
			schedules.update("budget", weekly, { status: "paused" });

			expect(() =>
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 409 }));
			schedules.update("budget", weekly, { status: "active" });
			expect(statuses(NOW)[0]).toEqual(["2026-03-02", "skipped", "skipped"]);
			expect(nextDateOf(weekly)).toBe("2026-03-09");
		});

		it("undoing a Skip from before a cadence edit keeps nextDate on the new cadence", () => {
			// Mondays, then edited to Tuesdays after the 2nd was skipped.
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
			schedules.update("budget", weekly, {
				nextDate: "2026-03-10",
				expectedNextDate: "2026-03-09",
			});

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-10", completed: false });
			expect(nextDateOf(weekly)).toBe("2026-03-10");
			expect(statuses(NOW).map(([date]) => date)).toEqual([
				"2026-03-10",
				"2026-03-17",
				"2026-03-24",
				"2026-03-31",
			]);
		});

		it("undoing a Skip from before a monthly anchor-day edit keeps nextDate on the new cadence", () => {
			// The 5th, then edited to the 15th after the 5 Jan Skip and 5 Feb post.
			const monthly = schedule({
				frequency: "monthly",
				nextDate: "2026-01-05",
			});
			schedules.skipOccurrence("budget", monthly, "2026-01-05", "editor");
			schedules.postOccurrence("budget", monthly, "2026-02-05", "editor");
			schedules.update("budget", monthly, {
				nextDate: "2026-03-15",
				expectedNextDate: "2026-03-05",
			});

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					monthly,
					"2026-01-05",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-15", completed: false });
			expect(nextDateOf(monthly)).toBe("2026-03-15");
		});

		it("undoing a Skip from before a twice-a-month anchor-day edit keeps nextDate on the new cadence", () => {
			// The 1st and 15th, then edited to the 10th and 25th.
			const twice = schedule({
				frequency: "twice_a_month",
				nextDate: "2026-02-01",
			});
			schedules.skipOccurrence("budget", twice, "2026-02-01", "editor");
			schedules.update("budget", twice, {
				nextDate: "2026-03-10",
				expectedNextDate: "2026-02-15",
			});

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					twice,
					"2026-02-01",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-10", completed: false });
			expect(nextDateOf(twice)).toBe("2026-03-10");
		});

		it("undoing a Skip on a month-based schedule moves nextDate back when the cadence is unchanged", () => {
			const monthly = schedule({
				frequency: "monthly",
				nextDate: "2026-01-31",
			});
			schedules.skipOccurrence("budget", monthly, "2026-01-31", "editor");
			schedules.skipOccurrence("budget", monthly, "2026-02-28", "editor");
			expect(nextDateOf(monthly)).toBe("2026-03-31");

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					monthly,
					"2026-01-31",
					"editor",
				),
			).toEqual({ nextDate: "2026-01-31", completed: false });
		});

		it("undoing a Skip before a manual nextDate jump deletes the Skip and keeps nextDate so catch-up posts nothing", () => {
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				autoPost: true,
			});
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
			schedules.update("budget", weekly, {
				nextDate: "2026-04-06",
				expectedNextDate: "2026-03-09",
			});

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toEqual({ nextDate: "2026-04-06", completed: false });
			expect(nextDateOf(weekly)).toBe("2026-04-06");
			expect(statuses(new Date("2026-03-31T12:00:00Z"))).toEqual([]);
			expect(() =>
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 409 }));

			schedules.catchUp("budget", new Date("2026-03-31T12:00:00Z"));
			expect(postedRows(weekly)).toEqual([]);
		});

		it("unlinking before a manual nextDate jump deletes the Link, frees its transaction, and keeps nextDate", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const row = ledgerRow({
				date: "2026-03-16",
				amount: -299,
				cleared: true,
			});
			schedules.linkOccurrence("budget", weekly, "2026-03-02", row, "editor");
			schedules.update("budget", weekly, {
				nextDate: "2026-03-16",
				expectedNextDate: "2026-03-09",
			});

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-16", completed: false });
			expect(nextDateOf(weekly)).toBe("2026-03-16");
			expect(recurring.getScheduleHistory("budget", weekly, NOW)).toEqual([]);
			expect(statuses()).toEqual([
				["2026-03-16", "paid_as_expected", null],
				["2026-03-23", "upcoming", null],
				["2026-03-30", "upcoming", null],
			]);
		});

		it("undoing a Skip when an in-between occurrence is a Link whose transaction was deleted or hidden deletes the Skip and keeps nextDate", () => {
			for (const loseBy of ["delete", "hide"] as const) {
				const weekly = schedule({
					frequency: "weekly",
					nextDate: "2026-03-02",
					autoPost: true,
				});
				const row = ledgerRow({ date: "2026-03-09", amount: -299 });
				schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
				schedules.linkOccurrence("budget", weekly, "2026-03-09", row, "editor");
				expect(nextDateOf(weekly)).toBe("2026-03-16");
				if (loseBy === "delete") {
					new TransactionService(db).delete("budget", row);
				} else {
					new TransactionService(db).update("budget", row, { isHidden: true });
				}

				expect(
					schedules.undoOccurrenceOverride(
						"budget",
						weekly,
						"2026-03-02",
						"editor",
					),
				).toEqual({ nextDate: "2026-03-16", completed: false });
				expect(nextDateOf(weekly)).toBe("2026-03-16");
				expect(
					month("2026-03", new Date("2026-03-10T12:00:00Z"))
						.occurrences.filter(({ scheduleId }) => scheduleId === weekly)
						.map(({ dueDate, status, override }) => [
							dueDate,
							status,
							override,
						]),
				).toEqual([
					["2026-03-09", "missed", "linked"],
					["2026-03-16", "upcoming", null],
					["2026-03-23", "upcoming", null],
					["2026-03-30", "upcoming", null],
				]);

				schedules.catchUp("budget", new Date("2026-03-10T12:00:00Z"));
				expect(postedRows(weekly)).toEqual([]);
			}
		});

		it("undoing a Skip when an in-between posted occurrence's ledger row was deleted deletes the Skip and keeps nextDate", () => {
			const weekly = schedule({
				frequency: "weekly",
				nextDate: "2026-03-02",
				autoPost: true,
			});
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
			const posted = schedules.postOccurrence(
				"budget",
				weekly,
				"2026-03-09",
				"editor",
			);
			expect(nextDateOf(weekly)).toBe("2026-03-16");
			new TransactionService(db).delete("budget", posted.transactionId);

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-16", completed: false });
			expect(nextDateOf(weekly)).toBe("2026-03-16");

			schedules.catchUp("budget", new Date("2026-03-10T12:00:00Z"));
			expect(postedRows(weekly)).toEqual([]);
		});

		it("undoing a Skip moves nextDate back when every in-between occurrence is posted, skipped, or live-linked", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			const linkedRow = ledgerRow({
				date: "2026-03-24",
				amount: -299,
				cleared: true,
			});
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");
			schedules.postOccurrence("budget", weekly, "2026-03-09", "editor");
			schedules.skipOccurrence("budget", weekly, "2026-03-16", "editor");
			schedules.linkOccurrence(
				"budget",
				weekly,
				"2026-03-23",
				linkedRow,
				"editor",
			);
			expect(nextDateOf(weekly)).toBe("2026-03-30");

			expect(
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"editor",
				),
			).toEqual({ nextDate: "2026-03-02", completed: false });
			expect(nextDateOf(weekly)).toBe("2026-03-02");

			expect(
				schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor"),
			).toEqual({ nextDate: "2026-03-30", completed: false });
		});

		it("rejects undo from a Viewer", () => {
			const weekly = schedule({ frequency: "weekly", nextDate: "2026-03-02" });
			schedules.skipOccurrence("budget", weekly, "2026-03-02", "editor");

			expect(() =>
				schedules.undoOccurrenceOverride(
					"budget",
					weekly,
					"2026-03-02",
					"viewer",
				),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(statuses(NOW)[0]).toEqual(["2026-03-02", "skipped", "skipped"]);
			expect(nextDateOf(weekly)).toBe("2026-03-09");
		});
	});

	describe("posted occurrences after an account change", () => {
		const MARCH = "2026-03-03";

		/** What the month and the history each resolve March's occurrence to. */
		function marchResolutions(scheduleId: string) {
			const view = ({ dueDate, resolution }: RecurringOccurrenceDto) => [
				dueDate,
				resolution?.via ?? null,
				resolution?.transactionId ?? null,
			];
			return {
				month: month()
					.occurrences.filter((row) => row.scheduleId === scheduleId)
					.map(view),
				history: recurring
					.getScheduleHistory("budget", scheduleId, NOW)
					.map(view),
			};
		}

		function resolvedBy(transactionId: string) {
			const row = [MARCH, "schedule", transactionId];
			return { month: [row], history: [row] };
		}

		/** Skip, Link and Enter Now all refuse March, writing nothing. */
		function expectMarchLocked(scheduleId: string) {
			const spare = ledgerRow({ date: MARCH, amount: -299 });
			const before = db.select().from(schema.transaction).all();
			const refusal = expect.objectContaining({
				status: 409,
				message: "Scheduled occurrence has already been posted",
			});
			expect(() =>
				schedules.skipOccurrence("budget", scheduleId, MARCH),
			).toThrow(refusal);
			expect(() =>
				schedules.linkOccurrence("budget", scheduleId, MARCH, spare, "editor"),
			).toThrow(refusal);
			expect(() =>
				schedules.postOccurrence("budget", scheduleId, MARCH),
			).toThrow(refusal);
			expect(db.select().from(schema.transaction).all()).toEqual(before);
		}

		function post(scheduleId: string): string {
			return schedules.postOccurrence("budget", scheduleId, MARCH)
				.transactionId;
		}

		it.each(["active", "paused", "ended"] as const)(
			"keeps a posted occurrence of a schedule moved to another account and then %s",
			(status) => {
				const bill = schedule({ nextDate: MARCH });
				const posted = post(bill);
				schedules.update("budget", bill, { accountId: "savings", status });

				expect(marchResolutions(bill)).toEqual(resolvedBy(posted));
				if (status === "active") expectMarchLocked(bill);
			},
		);

		it("keeps a posted occurrence whose transaction moved to another account in the register", () => {
			const bill = schedule({ nextDate: MARCH });
			const posted = post(bill);
			new TransactionService(db).update("budget", posted, {
				accountId: "savings",
			});

			expect(marchResolutions(bill)).toEqual(resolvedBy(posted));
			expectMarchLocked(bill);
		});

		it.each([
			["swaps its accounts", "savings", "checking"],
			["changes only its destination", "checking", "card"],
			["moves both its accounts", "card", "savings"],
		])(
			"resolves a transfer to its primary transaction, never the counterpart, after the schedule %s",
			(_change, accountId, transferAccountId) => {
				db.insert(schema.financialAccount)
					.values({
						id: "card",
						budgetId: "budget",
						name: "Card",
						type: "credit_card",
					})
					.run();
				const transfer = schedule({
					nextDate: MARCH,
					payeeId: null,
					transferAccountId: "savings",
				});
				const posted = post(transfer);
				schedules.update("budget", transfer, { accountId, transferAccountId });

				expect(marchResolutions(transfer)).toEqual(resolvedBy(posted));

				// Hiding both sides leaves neither to resolve March; showing only the
				// counterpart again must not bring it back.
				db.update(schema.transaction).set({ isHidden: true }).run();
				db.update(schema.transaction)
					.set({ isHidden: false })
					.where(eq(schema.transaction.transferTransactionId, posted))
					.run();
				expect(marchResolutions(transfer)).toEqual({
					month: [[MARCH, null, null]],
					history: [],
				});
			},
		);

		it("resolves a split transfer to its parent, never the counterpart, after the schedule moves to the counterpart's account", () => {
			const split = schedule({
				nextDate: MARCH,
				splits: [
					{ amount: -200, transferAccountId: "savings" },
					{ amount: -99 },
				],
			});
			const posted = post(split);
			schedules.update("budget", split, {
				accountId: "savings",
				splits: [
					{ amount: -200, transferAccountId: "checking" },
					{ amount: -99 },
				],
			});

			expect(marchResolutions(split)).toEqual(resolvedBy(posted));
			expectMarchLocked(split);

			db.update(schema.transaction)
				.set({ isHidden: true })
				.where(eq(schema.transaction.id, posted))
				.run();
			expect(marchResolutions(split).history).toEqual([]);
		});
	});

	describe("schedule history", () => {
		it.each(["active", "paused", "ended"] as const)(
			"lists a %s schedule's posted and linked occurrences, newest first, whatever the month",
			(status) => {
				const bill = schedule({ nextDate: "2026-01-03", amount: -299 });
				const jan = schedules.postOccurrence("budget", bill, "2026-01-03");
				const feb = ledgerRow({
					date: "2026-02-06",
					amount: -350,
					cleared: true,
				});
				schedules.linkOccurrence("budget", bill, "2026-02-03", feb, "editor");
				schedules.skipOccurrence("budget", bill, "2026-03-03");
				schedules.update("budget", bill, { status });

				const history = recurring.getScheduleHistory("budget", bill, NOW);
				expect(history).toMatchObject([
					{
						scheduleId: bill,
						dueDate: "2026-02-03",
						scheduleStatus: status,
						status: "paid_amount_changed",
						delta: -51,
						resolution: { transactionId: feb, date: "2026-02-06", via: "link" },
					},
					{
						scheduleId: bill,
						dueDate: "2026-01-03",
						status: "paid_as_expected",
						resolution: { transactionId: jan.transactionId, via: "schedule" },
					},
				]);
			},
		);

		it("keeps two schedules on the same Payee apart", () => {
			const small = schedule({ nextDate: "2026-03-03", amount: -299 });
			const large = schedule({ nextDate: "2026-03-10", amount: -999 });
			const smallRow = schedules.postOccurrence("budget", small, "2026-03-03");
			schedules.postOccurrence("budget", large, "2026-03-10");

			expect(
				recurring
					.getScheduleHistory("budget", small, NOW)
					.map(({ scheduleId, resolution }) => [
						scheduleId,
						resolution?.transactionId,
					]),
			).toEqual([[small, smallRow.transactionId]]);
		});

		it("omits a deleted or hidden row and a schedule with no history", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			expect(recurring.getScheduleHistory("budget", bill, NOW)).toEqual([]);
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-03",
			);
			new TransactionService(db).delete("budget", transactionId);
			expect(recurring.getScheduleHistory("budget", bill, NOW)).toEqual([]);
		});

		it("keeps a posted occurrence tied to its date after the row is re-dated", () => {
			const bill = schedule({ nextDate: "2026-03-03" });
			const { transactionId } = schedules.postOccurrence(
				"budget",
				bill,
				"2026-03-03",
			);
			new TransactionService(db).update("budget", transactionId, {
				date: "2026-03-09",
			});

			expect(recurring.getScheduleHistory("budget", bill, NOW)).toMatchObject([
				{ dueDate: "2026-03-03", resolution: { date: "2026-03-09" } },
			]);
		});

		it("prefers a row on its own date and a Link over a posted row, with no date twice", () => {
			const bill = schedule({ nextDate: "2026-02-01" });
			const feb = schedules.postOccurrence("budget", bill, "2026-02-01");
			const mar = schedules.postOccurrence("budget", bill, "2026-03-01");
			// March's row was re-dated onto February's neighbor day, not February's own.
			new TransactionService(db).update("budget", mar.transactionId, {
				date: "2026-02-02",
			});
			const linked = ledgerRow({ date: "2026-04-06", amount: -299 });
			schedules.linkOccurrence("budget", bill, "2026-04-01", linked, "editor");

			const history = recurring.getScheduleHistory("budget", bill, NOW);
			expect(
				history.map(({ dueDate, resolution }) => [
					dueDate,
					resolution?.transactionId,
					resolution?.via,
				]),
			).toEqual([
				["2026-04-01", linked, "link"],
				["2026-03-01", mar.transactionId, "schedule"],
				["2026-02-01", feb.transactionId, "schedule"],
			]);
		});

		it("rejects a schedule in another budget or an unknown one", () => {
			const bill = schedule({});
			expect(() => recurring.getScheduleHistory("other", bill, NOW)).toThrow(
				"Schedule not found",
			);
			expect(() =>
				recurring.getScheduleHistory("budget", "missing", NOW),
			).toThrow("Schedule not found");
		});
	});
});
