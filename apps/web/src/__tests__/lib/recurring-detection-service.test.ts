import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { addMonths, type ScheduleFrequency } from "@/lib/contracts/common";
import type { CreateScheduledInput } from "@/lib/contracts/planning";
import { generateId } from "@/lib/id";
import { RecurringDetectionService } from "@/lib/services/recurring-detection-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { createTestDb } from "../test-utils";

/** Noon UTC on 2026-03-15: "today" for every test unless stated. */
const NOW = new Date("2026-03-15T12:00:00Z");

describe("RecurringDetectionService", () => {
	let db: ReturnType<typeof createTestDb>;
	let detection: RecurringDetectionService;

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
				{ id: "power", budgetId: "budget", name: "City  Power " },
				{ id: "employer", budgetId: "budget", name: "Employer" },
				{ id: "cafe", budgetId: "budget", name: "Cafe" },
				{ id: "other-apple", budgetId: "other", name: "Apple" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "bills", budgetId: "budget", name: "Bills" })
			.run();
		db.insert(schema.category)
			.values({
				groupId: "bills",
				id: "subscriptions",
				name: "Subscriptions",
			})
			.run();
		detection = new RecurringDetectionService(db);
	});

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
				cleared: true,
				reviewStatus: "reviewed",
				...values,
			})
			.run();
		return id;
	}

	function rows(
		dates: string[],
		values: Partial<typeof schema.transaction.$inferInsert> & {
			amount: number;
		},
	): void {
		for (const date of dates) ledgerRow({ ...values, date });
	}

	function schedule(input: Partial<CreateScheduledInput>): string {
		return new ScheduledTransactionService(db).create("budget", {
			accountId: "checking",
			frequency: "monthly",
			nextDate: "2026-04-10",
			amount: -999,
			payeeId: "apple",
			autoPost: false,
			...input,
		}).id;
	}

	function detect(now = NOW) {
		return detection.detect("budget", now);
	}

	/** The Apple streams of the worked example: $2.99 on the 3rd, $9.99 on the 10th. */
	function seedApple(): void {
		rows(["2025-12-03", "2026-01-03", "2026-02-03", "2026-03-03"], {
			amount: -299,
			categoryId: "subscriptions",
		});
		rows(["2026-01-10", "2026-02-10", "2026-03-10"], { amount: -999 });
	}

	describe("worked example", () => {
		it("detects two monthly Apple candidates, one per amount", () => {
			seedApple();
			expect(detect()).toEqual([
				{
					patternKey: '["apple","monthly","-299"]',
					payeeId: "apple",
					payeeName: "Apple",
					frequency: "monthly",
					amount: -299,
					minAmount: -299,
					maxAmount: -299,
					suggestedAutoPost: true,
					accountId: "checking",
					accountName: "Checking",
					categoryId: "subscriptions",
					categoryName: "Subscriptions",
					history: [
						{
							transactionId: expect.any(String),
							date: "2025-12-03",
							amount: -299,
						},
						{
							transactionId: expect.any(String),
							date: "2026-01-03",
							amount: -299,
						},
						{
							transactionId: expect.any(String),
							date: "2026-02-03",
							amount: -299,
						},
						{
							transactionId: expect.any(String),
							date: "2026-03-03",
							amount: -299,
						},
					],
				},
				{
					patternKey: '["apple","monthly","-999"]',
					payeeId: "apple",
					payeeName: "Apple",
					frequency: "monthly",
					amount: -999,
					minAmount: -999,
					maxAmount: -999,
					suggestedAutoPost: true,
					accountId: "checking",
					accountName: "Checking",
					categoryId: null,
					categoryName: null,
					history: [
						{
							transactionId: expect.any(String),
							date: "2026-01-10",
							amount: -999,
						},
						{
							transactionId: expect.any(String),
							date: "2026-02-10",
							amount: -999,
						},
						{
							transactionId: expect.any(String),
							date: "2026-03-10",
							amount: -999,
						},
					],
				},
			]);
		});

		it("leaves out the $9.99 stream once an Active schedule covers it", () => {
			seedApple();
			schedule({ amount: -999, nextDate: "2026-04-10" });
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-299"]',
			]);
		});
	});

	describe("streams", () => {
		it("proposes nothing for fewer than 3 transactions or an inconsistent cadence", () => {
			rows(["2026-02-10", "2026-03-10"], { amount: -999 });
			rows(["2026-01-05", "2026-01-19", "2026-03-01"], {
				payeeId: "cafe",
				amount: -450,
			});
			// Monthly, but one month was missed.
			rows(["2025-11-20", "2025-12-20", "2026-02-20"], {
				payeeId: "employer",
				amount: 250_000,
			});
			expect(detect()).toEqual([]);
		});

		it("ignores transfers (split ones too), opening and adjustment rows, hidden rows, and other budgets", () => {
			const dates = ["2026-01-10", "2026-02-10", "2026-03-10"];
			for (const date of dates) {
				const counterpart = ledgerRow({
					accountId: "savings",
					date,
					amount: 999,
				});
				const outflow = ledgerRow({
					date,
					amount: -999,
					transferTransactionId: counterpart,
				});
				db.update(schema.transaction)
					.set({ transferTransactionId: outflow })
					.where(eq(schema.transaction.id, counterpart))
					.run();
			}
			for (const date of dates) {
				const parent = ledgerRow({ date, amount: -4_999 });
				// The transfer leg points back at its split parent.
				const counterpart = ledgerRow({
					accountId: "savings",
					date,
					amount: 2_000,
					transferTransactionId: parent,
				});
				db.insert(schema.transactionSplit)
					.values([
						{ id: generateId(), transactionId: parent, amount: -2_999 },
						{
							id: generateId(),
							transactionId: parent,
							amount: -2_000,
							transferTransactionId: counterpart,
						},
					])
					.run();
			}
			rows(dates, { amount: -1_999, entryKind: "opening" });
			rows(dates, { amount: -2_999, entryKind: "adjustment" });
			rows(dates, { amount: -3_999, isHidden: true });
			rows(dates, {
				accountId: "other-checking",
				payeeId: "other-apple",
				amount: -999,
			});
			expect(detect()).toEqual([]);
		});

		it("ignores rows a schedule posted and rows dated after today", () => {
			const bill = schedule({ amount: -999, nextDate: "2026-01-10" });
			rows(["2026-01-10", "2026-02-10", "2026-03-10"], {
				amount: -999,
				scheduledTransactionId: bill,
			});
			// The schedule's amount no longer covers the posted rows' stream.
			db.update(schema.scheduledTransaction)
				.set({ amount: -1_099 })
				.where(eq(schema.scheduledTransaction.id, bill))
				.run();
			rows(["2026-03-20", "2026-04-20", "2026-05-20"], { amount: -499 });
			expect(detect()).toEqual([]);
		});

		it("ignores rows resolved by a live Occurrence Link even when the schedule's amount differs", () => {
			const schedules = new ScheduledTransactionService(db);
			const repriced = schedule({
				amount: -1_099,
				nextDate: "2026-01-10",
				autoPost: false,
			});
			const appleLinks = (
				["2026-01-10", "2026-02-10", "2026-03-10"] as const
			).map((date) => [date, ledgerRow({ date, amount: -999 })] as const);

			const utility = schedule({
				payeeId: "power",
				amount: -20_000,
				nextDate: "2026-01-05",
				autoPost: false,
			});
			const utilityLinks = (
				[
					["2026-01-05", "2026-01-06", -9_830],
					["2026-02-05", "2026-02-05", -12_004],
					["2026-03-05", "2026-03-05", -7_150],
				] as const
			).map(
				([dueDate, date, amount]) =>
					[dueDate, ledgerRow({ payeeId: "power", date, amount })] as const,
			);

			// Neither schedule's stored amount covers its stream on amount alone.
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-999"]',
				'["city power","monthly","-*"]',
			]);

			for (const [dueDate, transactionId] of appleLinks) {
				schedules.linkOccurrence(
					"budget",
					repriced,
					dueDate,
					transactionId,
					"editor",
				);
			}
			for (const [dueDate, transactionId] of utilityLinks) {
				schedules.linkOccurrence(
					"budget",
					utility,
					dueDate,
					transactionId,
					"editor",
				);
			}
			expect(detect()).toEqual([]);

			// Unlinking frees the rows back into detection.
			for (const [dueDate] of appleLinks) {
				schedules.undoOccurrenceOverride("budget", repriced, dueDate, "editor");
			}
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-999"]',
			]);
		});

		it("proposes a variable-amount stream on a consistent cadence with autoPost off", () => {
			const bills: [string, number][] = [
				["2025-12-05", -4_512],
				["2026-01-06", -9_830],
				["2026-02-05", -12_004],
				["2026-03-05", -7_150],
			];
			for (const [date, amount] of bills) {
				ledgerRow({ payeeId: "power", date, amount });
			}
			expect(detect()).toEqual([
				expect.objectContaining({
					patternKey: '["city power","monthly","-*"]',
					payeeName: "City  Power ",
					frequency: "monthly",
					amount: -7_150,
					minAmount: -12_004,
					maxAmount: -4_512,
					suggestedAutoPost: false,
				}),
			]);
			expect(detect()[0].history.map(({ date }) => date)).toEqual(
				bills.map(([date]) => date),
			);
		});

		it("suggests autoPost for a varying stream whose amounts vary narrowly", () => {
			rows(["2026-01-02"], { payeeId: "power", amount: -10_000 });
			rows(["2026-02-02"], { payeeId: "power", amount: -10_400 });
			rows(["2026-03-02"], { payeeId: "power", amount: -10_200 });
			expect(detect()).toMatchObject([
				{
					patternKey: '["city power","monthly","-*"]',
					suggestedAutoPost: true,
				},
			]);
		});

		it("detects a varying stream beside a fixed one from the same Payee", () => {
			rows(["2026-01-03", "2026-02-03", "2026-03-03"], { amount: -299 });
			rows(["2026-01-12"], { amount: -1_499 });
			rows(["2026-02-11"], { amount: -899 });
			rows(["2026-03-12"], { amount: -2_099 });
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-299"]',
				'["apple","monthly","-*"]',
			]);
		});

		it("separates inflows from outflows of the same Payee", () => {
			rows(["2026-01-03", "2026-02-03", "2026-03-03"], { amount: -299 });
			rows(["2026-01-15", "2026-02-15", "2026-03-15"], { amount: 299 });
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-299"]',
				'["apple","monthly","299"]',
			]);
		});

		it.each([
			["weekly", ["2026-02-22", "2026-03-01", "2026-03-09", "2026-03-15"]],
			["biweekly", ["2026-01-30", "2026-02-13", "2026-02-27", "2026-03-13"]],
			["monthly", ["2025-12-31", "2026-01-31", "2026-02-28"]],
			[
				"every_3_months",
				["2025-06-15", "2025-09-15", "2025-12-15", "2026-03-15"],
			],
			["yearly", ["2024-03-14", "2025-03-14", "2026-03-14"]],
		])("detects a %s cadence", (frequency, dates) => {
			rows(dates, { payeeId: "employer", amount: 100_000 });
			expect(detect()).toMatchObject([
				{ frequency, history: dates.map((date) => ({ date })) },
			]);
		});

		it("reads back 18 months, proposing only the transactions in that window", () => {
			// 18 months before 2026-03-15 is 2024-09-15.
			const dates = Array.from(
				{ length: 20 },
				(_, index) => `${addMonths("2024-08", index)}-14`,
			);
			rows(dates, { amount: -999 });
			const [candidate] = detect();
			expect(candidate.history.map(({ date }) => date)).toEqual(dates.slice(2));
			expect(candidate.history[0].date).toBe("2024-10-14");
		});

		it("keeps a steady yearly stream proposed until its next transaction is overdue", () => {
			rows(["2024-01-15", "2025-01-15", "2026-01-15"], {
				payeeId: "employer",
				amount: 50_000,
			});
			for (const now of ["2026-03-15", "2026-12-09", "2027-01-30"]) {
				expect(detect(new Date(`${now}T12:00:00Z`))).toMatchObject([
					{ frequency: "yearly", history: [{}, {}, {}] },
				]);
			}
			expect(detect(new Date("2027-01-31T12:00:00Z"))).toEqual([]);
		});

		it("stops proposing a stream once its next transaction is overdue", () => {
			// Monthly allows up to 35 days: the 2026-03-03 charge's successor is
			// overdue from 2026-04-08.
			seedApple();
			expect(detect(new Date("2026-04-07T12:00:00Z"))).toHaveLength(2);
			expect(
				detect(new Date("2026-04-08T12:00:00Z")).map(
					({ patternKey }) => patternKey,
				),
			).toEqual(['["apple","monthly","-999"]']);
		});

		it("drops an old price once a subscription's price changes", () => {
			rows(["2025-10-05", "2025-11-05", "2025-12-05"], { amount: -1_549 });
			rows(["2026-01-05", "2026-02-05", "2026-03-05"], { amount: -1_799 });
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-1799"]',
			]);
		});

		it("treats Payees whose names differ only by case or spacing as one", () => {
			db.insert(schema.payee)
				.values({ id: "apple-lower", budgetId: "budget", name: " apple" })
				.run();
			rows(["2026-01-03", "2026-02-03"], { amount: -299 });
			rows(["2026-03-03"], { payeeId: "apple-lower", amount: -299 });
			expect(detect()).toMatchObject([
				{
					patternKey: '["apple","monthly","-299"]',
					payeeId: "apple-lower",
					payeeName: " apple",
					history: [{}, {}, {}],
				},
			]);
		});

		it("is deterministic: the same ledger yields the same candidates", () => {
			seedApple();
			rows(["2026-01-05", "2026-02-05", "2026-03-05"], {
				payeeId: "power",
				amount: -6_000,
			});
			expect(detect()).toEqual(detect());
			expect(detect().map(({ payeeName }) => payeeName)).toEqual([
				"Apple",
				"Apple",
				"City  Power ",
			]);
		});

		it("uses the latest transaction's account and Category", () => {
			rows(["2026-01-03", "2026-02-03"], { amount: -299 });
			rows(["2026-03-03"], {
				accountId: "savings",
				amount: -299,
				categoryId: "subscriptions",
			});
			expect(detect()).toMatchObject([
				{
					accountId: "savings",
					accountName: "Savings",
					categoryId: "subscriptions",
					categoryName: "Subscriptions",
				},
			]);
		});
	});

	describe("one-off rows in a varying stream", () => {
		/** City Power bills on the 5th for the `count` months up to March 2026. */
		function seedBills(count: number): string[] {
			const dates = Array.from(
				{ length: count },
				(_, index) => `${addMonths("2026-03", index + 1 - count)}-05`,
			);
			dates.forEach((date, index) => {
				ledgerRow({ payeeId: "power", date, amount: -9_000 - index * 100 });
			});
			return dates;
		}

		function fee(date: string, amount = -2_500): void {
			ledgerRow({ payeeId: "power", date, amount });
		}

		it("skips one off-cadence row, leaving it out of the dates and amounts", () => {
			const dates = seedBills(6);
			fee("2025-12-18");
			expect(detect()).toEqual([
				expect.objectContaining({
					patternKey: '["city power","monthly","-*"]',
					frequency: "monthly",
					amount: -9_500,
					minAmount: -9_500,
					maxAmount: -9_000,
					history: dates.map((date) => expect.objectContaining({ date })),
				}),
			]);
		});

		it.each([
			{ bills: 5, fees: ["2025-12-18"], proposed: false },
			{ bills: 11, fees: ["2025-08-18", "2025-12-18"], proposed: false },
			{ bills: 12, fees: ["2025-08-18", "2025-12-18"], proposed: true },
		])(
			"allows one skipped row per 6 on the cadence: $bills bills, fees $fees",
			({ bills, fees, proposed }) => {
				const dates = seedBills(bills);
				for (const [index, date] of fees.entries()) fee(date, -2_500 - index);
				expect(
					detect().map(({ history }) => history.map(({ date }) => date)),
				).toEqual(proposed ? [dates] : []);
			},
		);

		it("does not skip two off-cadence rows in a row", () => {
			seedBills(12);
			fee("2025-12-15", -2_500);
			fee("2025-12-20", -2_600);
			expect(detect()).toEqual([]);
		});

		it("does not bridge a missed period", () => {
			seedBills(12);
			db.delete(schema.transaction)
				.where(eq(schema.transaction.date, "2025-10-05"))
				.run();
			expect(detect()).toEqual([]);
		});

		it.each(["2025-10-02", "2025-12-07", "2026-03-07", "2026-03-12"])(
			"keeps the bill, not a one-off row close to it on %s",
			(date) => {
				const dates = seedBills(6);
				fee(date);
				expect(detect()[0].history.map((row) => row.date)).toEqual(dates);
			},
		);

		const BILLS_ON_THE_5TH = [
			"2025-12-05",
			"2026-01-05",
			"2026-02-05",
			"2026-03-05",
			"2026-04-06",
			"2026-05-05",
		];
		const BILLS_ON_THE_1ST = [
			"2026-03-02",
			"2026-04-01",
			"2026-05-01",
			"2026-06-01",
			"2026-07-01",
			"2026-08-03",
			"2026-09-01",
		];
		it.each([
			{
				name: "bills on the 31st",
				bills: [
					"2025-10-31",
					"2025-11-30",
					"2025-12-31",
					"2026-01-31",
					"2026-02-28",
					"2026-03-31",
				],
				oneOff: "2026-03-28",
				today: "2026-04-01",
			},
			{
				name: "bills on the 31st, once the next one arrived",
				bills: [
					"2025-10-31",
					"2025-11-30",
					"2025-12-31",
					"2026-01-31",
					"2026-02-28",
					"2026-03-31",
					"2026-04-30",
				],
				oneOff: "2026-03-28",
				today: "2026-05-01",
			},
			{
				name: "bills on the 30th",
				bills: [
					"2025-10-30",
					"2025-11-30",
					"2025-12-30",
					"2026-01-30",
					"2026-02-28",
					"2026-03-30",
				],
				oneOff: "2026-03-28",
				today: "2026-04-01",
			},
			{
				name: "bills on the 31st, the first in a short month",
				bills: [
					"2025-02-28",
					"2025-03-31",
					"2025-04-30",
					"2025-05-31",
					"2025-06-30",
					"2025-07-31",
				],
				oneOff: "2025-03-28",
				today: "2025-08-05",
			},
			{
				name: "bills on the 5th, one moved by a weekend",
				bills: BILLS_ON_THE_5TH,
				oneOff: "2026-05-06",
				today: "2026-05-07",
			},
			{
				name: "bills on the 1st, two moved by weekends",
				bills: BILLS_ON_THE_1ST,
				oneOff: "2026-09-02",
				today: "2026-09-05",
			},
			{
				name: "bills on the 1st, two moved by weekends",
				bills: BILLS_ON_THE_1ST,
				oneOff: "2026-09-03",
				today: "2026-09-05",
			},
			{
				name: "bills every 28 days",
				bills: [
					"2026-01-05",
					"2026-02-02",
					"2026-03-02",
					"2026-03-30",
					"2026-04-27",
					"2026-05-25",
				],
				oneOff: "2026-06-01",
				today: "2026-06-02",
			},
			{
				name: "bills every 29 days",
				bills: [
					"2026-01-05",
					"2026-02-03",
					"2026-03-04",
					"2026-04-02",
					"2026-05-01",
					"2026-05-30",
				],
				oneOff: "2026-06-01",
				today: "2026-06-02",
			},
			{
				name: "bills every 30 days",
				bills: [
					"2026-05-01",
					"2026-05-31",
					"2026-06-30",
					"2026-07-30",
					"2026-08-29",
					"2026-09-28",
					"2026-10-28",
				],
				oneOff: "2026-10-30",
				today: "2026-10-31",
			},
			{
				name: "bills every 90 days",
				bills: [
					"2025-01-05",
					"2025-04-05",
					"2025-07-04",
					"2025-10-02",
					"2025-12-31",
					"2026-03-31",
				],
				oneOff: "2026-04-03",
				today: "2026-04-04",
			},
			{
				name: "weekly bills, one moved by a holiday",
				bills: [
					"2026-04-20",
					"2026-04-27",
					"2026-05-04",
					"2026-05-11",
					"2026-05-18",
					"2026-05-26",
					"2026-06-01",
				],
				oneOff: "2026-06-02",
				today: "2026-06-03",
			},
		])(
			"keeps every bill, not a one-off row on $oneOff: $name",
			({ bills, oneOff, today }) => {
				for (const [index, date] of bills.entries()) {
					ledgerRow({ payeeId: "power", date, amount: -9_000 - index * 100 });
				}
				fee(oneOff);
				const [candidate] = detect(new Date(`${today}T12:00:00Z`));
				expect(candidate.history.map(({ date }) => date)).toEqual(bills);
				expect(candidate.maxAmount).toBe(-9_000);
			},
		);

		it("keeps the bill on the stream's day even when a one-off row's amount is closer to the next bill", () => {
			const bills: [string, number][] = [
				["2026-01-31", -20_000],
				["2026-02-28", -10_000],
				["2026-03-31", -11_000],
				["2026-04-30", -12_000],
				["2026-05-31", -13_000],
				["2026-06-30", -14_000],
			];
			for (const [date, amount] of bills) {
				ledgerRow({ payeeId: "power", date, amount });
			}
			fee("2026-01-28", -5_000);
			const [candidate] = detect(new Date("2026-07-01T12:00:00Z"));
			expect(
				candidate.history.map(({ date, amount }) => [date, amount]),
			).toEqual(bills);
		});

		it.each([
			{ billId: "a", feeId: "b" },
			{ billId: "b", feeId: "a" },
		])(
			"keeps the bill whose amount fits, not a one-off row of the same date (ids $billId, $feeId)",
			({ billId, feeId }) => {
				seedBills(6);
				db.update(schema.transaction)
					.set({ id: billId })
					.where(eq(schema.transaction.date, "2026-03-05"))
					.run();
				ledgerRow({
					id: feeId,
					payeeId: "power",
					date: "2026-03-05",
					amount: -2_500,
				});
				expect(detect()).toMatchObject([
					{ amount: -9_500, minAmount: -9_500, maxAmount: -9_000 },
				]);
			},
		);

		it.each([
			{ largerId: "a", smallerId: "b" },
			{ largerId: "b", smallerId: "a" },
		])(
			"keeps the larger of two same-date rows that fit equally well (ids $largerId, $smallerId)",
			({ largerId, smallerId }) => {
				// The five bills before it end at -9,400: both rows are 100 away.
				seedBills(6);
				db.delete(schema.transaction)
					.where(eq(schema.transaction.date, "2026-03-05"))
					.run();
				for (const [id, amount] of [
					[largerId, -9_500],
					[smallerId, -9_300],
				] as const) {
					ledgerRow({ id, payeeId: "power", date: "2026-03-05", amount });
				}
				expect(detect()).toMatchObject([{ amount: -9_500 }]);
			},
		);

		it("stops proposing the stream once overdue, even after a later one-off row", () => {
			seedBills(6);
			fee("2026-04-14");
			expect(detect(new Date("2026-04-15T12:00:00Z"))).toEqual([]);
		});

		it("keeps an exact amount strict: an extra charge of it proposes nothing", () => {
			rows(
				["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03"].map(
					(month) => `${month}-10`,
				),
				{ amount: -999 },
			);
			rows(["2025-12-22"], { amount: -999 });
			expect(detect()).toEqual([]);
		});

		it("does not let a schedule for the skipped row's amount cover the stream", () => {
			seedBills(6);
			fee("2025-12-18");
			schedule({ payeeId: "power", amount: -2_500, nextDate: "2026-04-05" });
			expect(detect()).toHaveLength(1);
			schedule({ payeeId: "power", amount: -9_250, nextDate: "2026-04-05" });
			expect(detect()).toEqual([]);
		});
	});

	describe("scheduled patterns", () => {
		it("keeps a monthly stream proposed beside a yearly schedule of the same amount", () => {
			seedApple();
			schedule({ frequency: "yearly", amount: -999 });
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-299"]',
				'["apple","monthly","-999"]',
			]);
		});

		it("covers a varying stream only on the stream's cadence", () => {
			rows(["2026-01-05"], { payeeId: "power", amount: -4_500 });
			rows(["2026-02-05"], { payeeId: "power", amount: -9_000 });
			rows(["2026-03-05"], { payeeId: "power", amount: -12_000 });
			schedule({ payeeId: "power", frequency: "yearly", amount: -8_000 });
			expect(detect()).toHaveLength(1);
			schedule({ payeeId: "power", frequency: "monthly", amount: -8_000 });
			expect(detect()).toEqual([]);
		});

		it.each<[ScheduleFrequency, number | null, string | null]>([
			["once", null, null],
			["daily", null, null],
			["weekly", null, "weekly"],
			["biweekly", null, "biweekly"],
			["twice_a_month", null, "biweekly"],
			["every_4_weeks", null, "monthly"],
			["monthly", null, "monthly"],
			["every_other_month", null, null],
			["every_3_months", null, "every_3_months"],
			["every_4_months", null, null],
			["twice_a_year", null, null],
			["yearly", null, "yearly"],
			["every_other_year", null, null],
			["custom_days", 7, "weekly"],
			["custom_days", 10, null],
			["custom_days", 30, "monthly"],
			["custom_days", 90, "every_3_months"],
			["custom_days", 365, "yearly"],
		])(
			"matches a %s schedule (interval %s) to the %s cadence",
			(frequency, intervalDays, covered) => {
				const streams: [string, number, string[]][] = [
					["weekly", -100, ["2026-03-01", "2026-03-08", "2026-03-15"]],
					["biweekly", -200, ["2026-02-13", "2026-02-27", "2026-03-13"]],
					["monthly", -300, ["2026-01-10", "2026-02-10", "2026-03-10"]],
					["every_3_months", -400, ["2025-09-15", "2025-12-15", "2026-03-15"]],
					["yearly", -500, ["2024-03-14", "2025-03-14", "2026-03-14"]],
				];
				for (const [, amount, dates] of streams) {
					rows(dates, { amount });
					schedule({ amount, frequency, intervalDays });
				}
				expect(detect().map((candidate) => candidate.frequency)).toEqual(
					streams.map(([cadence]) => cadence).filter((c) => c !== covered),
				);
			},
		);

		it.each(["active", "paused", "ended"] as const)(
			"leaves out a stream a %s schedule covers",
			(status) => {
				seedApple();
				const id = schedule({ amount: -299, nextDate: "2026-04-03" });
				db.update(schema.scheduledTransaction)
					.set({ status })
					.where(eq(schema.scheduledTransaction.id, id))
					.run();
				expect(detect().map(({ patternKey }) => patternKey)).toEqual([
					'["apple","monthly","-999"]',
				]);
			},
		);

		it("keeps a stream whose Payee's schedule has another amount or sign", () => {
			seedApple();
			schedule({ amount: -499 });
			schedule({ amount: 299 });
			expect(detect()).toHaveLength(2);
		});

		it("leaves out a varying stream when its Payee's schedule amount lies within the stream's", () => {
			rows(["2026-01-05"], { payeeId: "power", amount: -4_500 });
			rows(["2026-02-05"], { payeeId: "power", amount: -9_000 });
			rows(["2026-03-05"], { payeeId: "power", amount: -12_000 });
			const id = schedule({
				payeeId: "power",
				amount: -15_000,
				nextDate: "2026-04-05",
			});
			expect(detect()).toHaveLength(1);
			db.update(schema.scheduledTransaction)
				.set({ amount: -8_000 })
				.where(eq(schema.scheduledTransaction.id, id))
				.run();
			expect(detect()).toEqual([]);
		});

		it("lets a schedule for a fixed stream's amount leave the Payee's varying stream proposed", () => {
			rows(["2026-01-03", "2026-02-03", "2026-03-03"], { amount: -299 });
			rows(["2026-01-12"], { amount: -1_499 });
			rows(["2026-02-11"], { amount: -899 });
			rows(["2026-03-12"], { amount: -2_099 });
			schedule({ amount: -299, nextDate: "2026-04-03" });
			expect(detect().map(({ patternKey }) => patternKey)).toEqual([
				'["apple","monthly","-*"]',
			]);
		});

		it("ignores transfer schedules", () => {
			seedApple();
			schedule({ amount: -999, transferAccountId: "savings" });
			expect(detect()).toHaveLength(2);
		});
	});
});
