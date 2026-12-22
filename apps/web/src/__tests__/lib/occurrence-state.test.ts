import { Database } from "bun:sqlite";
import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { Day } from "@/lib/contracts/common";
import type { CreateScheduledInput } from "@/lib/contracts/planning";
import { generateId } from "@/lib/id";
import {
	loadRecordedOccurrences,
	type OccurrenceSchedule,
	resolveMonth,
	resolveOccurrence,
} from "@/lib/services/occurrence-state";
import { RecurringService } from "@/lib/services/recurring-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { createTestDb } from "../test-utils";

type ScheduleValues = Partial<typeof schema.scheduledTransaction.$inferInsert>;

describe("loadRecordedOccurrences", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let accountId: string;

	beforeEach(() => {
		db = createTestDb();
		const userId = generateId();
		const budgetId = generateId();
		accountId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Planner",
				email: `${userId}@example.com`,
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "B", timezone: "UTC", createdBy: userId })
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
			})
			.run();
	});

	/** A monthly schedule on the 1st, next due 2026-03-01, unless overridden. */
	function schedule(values: ScheduleValues = {}): OccurrenceSchedule {
		const id = generateId();
		db.insert(schema.scheduledTransaction)
			.values({
				id,
				accountId,
				frequency: "monthly",
				nextDate: "2026-03-01",
				anchorDay: 1,
				amount: -1000,
				...values,
			})
			.run();
		return db
			.select()
			.from(schema.scheduledTransaction)
			.where(eq(schema.scheduledTransaction.id, id))
			.get() as OccurrenceSchedule;
	}

	function record(
		scheduleId: string,
		occurrenceDate: Day,
		status: "posted" | "skipped" | "linked",
		linkedTransactionId: string | null = null,
	) {
		db.insert(schema.scheduledTransactionOccurrence)
			.values({
				scheduledTransactionId: scheduleId,
				occurrenceDate,
				status,
				linkedTransactionId,
			})
			.run();
	}

	/** A ledger row in the schedule's account. */
	function row(
		date: Day,
		values: Partial<typeof schema.transaction.$inferInsert> = {},
	): string {
		const id = generateId();
		db.insert(schema.transaction)
			.values({ id, accountId, date, amount: -1000, ...values })
			.run();
		return id;
	}

	function postedRow(scheduleId: string, date: Day, isHidden = false) {
		return row(date, { scheduledTransactionId: scheduleId, isHidden });
	}

	function deleteRow(id: string) {
		db.delete(schema.transaction).where(eq(schema.transaction.id, id)).run();
	}

	function stateOf(
		s: OccurrenceSchedule,
		date: Day,
		options?: { after?: Day },
	) {
		return loadRecordedOccurrences(db, [s], options).stateOf(s.id, date);
	}

	function rowIdOf(state: ReturnType<typeof stateOf>) {
		return "row" in state ? state.row.id : null;
	}

	describe("open", () => {
		it("is open for an upcoming date with no record", () => {
			const s = schedule();
			expect(stateOf(s, "2026-04-01")).toEqual({ kind: "open" });
		});

		it("is open for a past date whose posted row was deleted (orphaned post)", () => {
			const s = schedule();
			record(s.id, "2026-02-01", "posted");
			expect(stateOf(s, "2026-02-01")).toEqual({ kind: "open" });
		});

		it("is open for a posted date whose only row is hidden", () => {
			const s = schedule();
			record(s.id, "2026-02-01", "posted");
			postedRow(s.id, "2026-02-01", true);
			expect(stateOf(s, "2026-02-01")).toEqual({ kind: "open" });
		});

		it("is open for a Link whose transaction is hidden or deleted", () => {
			const s = schedule();
			const hidden = row("2026-01-03", { isHidden: true });
			const deleted = row("2026-02-03");
			record(s.id, "2026-01-01", "linked", hidden);
			record(s.id, "2026-02-01", "linked", deleted);
			deleteRow(deleted);
			const recorded = loadRecordedOccurrences(db, [s]);
			expect(recorded.stateOf(s.id, "2026-01-01")).toEqual({ kind: "open" });
			expect(recorded.stateOf(s.id, "2026-02-01")).toEqual({ kind: "open" });
			expect(recorded.resolvedDates(s.id).size).toBe(0);
			expect(recorded.resolutions(s.id)).toEqual([]);
		});
	});

	describe("posted", () => {
		it("is posted with the row on its own date", () => {
			const s = schedule();
			record(s.id, "2026-02-01", "posted");
			const id = postedRow(s.id, "2026-02-01");
			const state = stateOf(s, "2026-02-01");
			expect(state.kind).toBe("posted");
			expect(rowIdOf(state)).toBe(id);
		});

		it("stays posted with its row after the row is re-dated", () => {
			const s = schedule();
			record(s.id, "2026-02-01", "posted");
			const id = postedRow(s.id, "2026-02-09");
			const state = stateOf(s, "2026-02-01");
			expect(state.kind).toBe("posted");
			expect(rowIdOf(state)).toBe(id);
		});

		it("prefers the row on the occurrence's own date when two rows share it", () => {
			const s = schedule();
			record(s.id, "2026-02-01", "posted");
			const own = postedRow(s.id, "2026-02-01");
			// Re-dated earlier, so it would sort first by date.
			postedRow(s.id, "2026-01-29");
			const recorded = loadRecordedOccurrences(db, [s]);
			expect(rowIdOf(recorded.stateOf(s.id, "2026-02-01"))).toBe(own);
			const resolutions = recorded.resolutions(s.id);
			expect(resolutions.map(({ date }) => date)).toEqual(["2026-02-01"]);
			expect(resolutions[0].state.row.id).toBe(own);
		});

		it("pairs two rows re-dated onto one date with their own occurrences", () => {
			const s = schedule();
			record(s.id, "2026-01-01", "posted");
			record(s.id, "2026-02-01", "posted");
			const first = postedRow(s.id, "2026-01-20");
			const second = postedRow(s.id, "2026-01-20");
			const recorded = loadRecordedOccurrences(db, [s]);
			const rowIds = recorded
				.resolutions(s.id)
				.map(({ state }) => state.row.id);
			expect(recorded.resolvedDates(s.id)).toEqual(
				new Set(["2026-01-01", "2026-02-01"]),
			);
			expect(rowIds.sort()).toEqual([first, second].sort());
		});

		it("resolves each occurrence once when a row is re-dated onto another's date", () => {
			const s = schedule({ anchorDay: 20, nextDate: "2026-03-20" });
			record(s.id, "2026-01-20", "posted");
			record(s.id, "2026-02-20", "posted");
			// February's row moved to the 24th, and January's onto 2026-02-20.
			const onFebruary24 = postedRow(s.id, "2026-02-24");
			const onFebruary20 = postedRow(s.id, "2026-02-20");
			const recorded = loadRecordedOccurrences(db, [s]);
			// Nothing records which occurrence a row was posted for, so pairing is
			// by date: the row now on 2026-02-20 resolves it, and the other row
			// takes the posted date left without one.
			const february = recorded.stateOf(s.id, "2026-02-20");
			expect(february.kind).toBe("posted");
			expect(rowIdOf(february)).toBe(onFebruary20);
			expect(
				recorded
					.resolutions(s.id)
					.map(({ date, state }) => [date, state.kind, state.row.id]),
			).toEqual([
				["2026-02-20", "posted", onFebruary20],
				["2026-01-20", "posted", onFebruary24],
			]);
		});

		it("keeps a stale posted record with a live row as posted (history)", () => {
			// Cadence moved to the 15th, so the posted 2026-03-01 is off cadence.
			const s = schedule({ anchorDay: 15, nextDate: "2026-02-15" });
			record(s.id, "2026-03-01", "posted");
			const id = postedRow(s.id, "2026-03-01");
			const recorded = loadRecordedOccurrences(db, [s]);
			const state = recorded.stateOf(s.id, "2026-03-01");
			expect(state.kind).toBe("posted");
			expect(rowIdOf(state)).toBe(id);
			expect(recorded.resolvedDates(s.id)).toEqual(new Set(["2026-03-01"]));
		});

		it("is off schedule for a stale posted record without a live row", () => {
			const s = schedule({ anchorDay: 15, nextDate: "2026-02-15" });
			record(s.id, "2026-03-01", "posted");
			expect(stateOf(s, "2026-03-01")).toEqual({ kind: "off_schedule" });
		});
	});

	describe("skipped", () => {
		it("is skipped for a Skip", () => {
			const s = schedule();
			record(s.id, "2026-04-01", "skipped");
			expect(stateOf(s, "2026-04-01")).toEqual({ kind: "skipped" });
		});

		it("is off schedule for a stale Skip", () => {
			const s = schedule();
			record(s.id, "2026-04-05", "skipped");
			const recorded = loadRecordedOccurrences(db, [s]);
			expect(recorded.stateOf(s.id, "2026-04-05")).toEqual({
				kind: "off_schedule",
			});
			expect(recorded.resolvedDates(s.id).size).toBe(0);
		});
	});

	describe("linked", () => {
		it("is linked with the live linked row", () => {
			const s = schedule();
			const id = row("2026-04-03");
			record(s.id, "2026-04-01", "linked", id);
			const recorded = loadRecordedOccurrences(db, [s]);
			const state = recorded.stateOf(s.id, "2026-04-01");
			expect(state.kind).toBe("linked");
			expect(rowIdOf(state)).toBe(id);
			expect(recorded.resolutions(s.id).map(({ date }) => date)).toEqual([
				"2026-04-01",
			]);
		});

		it("is off schedule for a stale Link", () => {
			const s = schedule();
			record(s.id, "2026-04-05", "linked", row("2026-04-05"));
			const recorded = loadRecordedOccurrences(db, [s]);
			expect(recorded.stateOf(s.id, "2026-04-05")).toEqual({
				kind: "off_schedule",
			});
			expect(recorded.resolutions(s.id)).toEqual([]);
		});
	});

	describe("off_schedule", () => {
		it("is off schedule for an off-cadence date with no record", () => {
			const s = schedule();
			expect(stateOf(s, "2026-04-02")).toEqual({ kind: "off_schedule" });
		});

		it("never comes from a stale record on a Paused or Ended schedule", () => {
			for (const status of ["paused", "ended"] as const) {
				const s = schedule({ status });
				record(s.id, "2026-04-05", "skipped");
				const linked = row("2026-04-06");
				record(s.id, "2026-04-06", "linked", linked);
				record(s.id, "2026-04-07", "posted");
				postedRow(s.id, "2026-04-07");
				const recorded = loadRecordedOccurrences(db, [s]);
				expect(recorded.stateOf(s.id, "2026-04-05")).toEqual({
					kind: "skipped",
				});
				expect(recorded.stateOf(s.id, "2026-04-06").kind).toBe("linked");
				expect(recorded.stateOf(s.id, "2026-04-07").kind).toBe("posted");
			}
		});
	});

	describe("resolvedDates and resolutions", () => {
		it("lists resolved dates and newest-first resolutions", () => {
			const s = schedule();
			record(s.id, "2026-01-01", "posted");
			const january = postedRow(s.id, "2026-01-01");
			record(s.id, "2026-02-01", "skipped");
			const linked = row("2026-03-02");
			record(s.id, "2026-03-01", "linked", linked);
			record(s.id, "2026-04-01", "posted");
			const recorded = loadRecordedOccurrences(db, [s]);
			expect(recorded.resolvedDates(s.id)).toEqual(
				new Set(["2026-01-01", "2026-02-01", "2026-03-01"]),
			);
			expect(
				recorded
					.resolutions(s.id)
					.map(({ date, state }) => [date, state.kind, state.row.id]),
			).toEqual([
				["2026-03-01", "linked", linked],
				["2026-01-01", "posted", january],
			]);
		});

		it("answers empty for a schedule with no records", () => {
			const s = schedule();
			const recorded = loadRecordedOccurrences(db, [s]);
			expect(recorded.resolvedDates(s.id).size).toBe(0);
			expect(recorded.resolutions(s.id)).toEqual([]);
		});
	});

	describe("after bound", () => {
		// Worked example: Monthly on the 1st, next due 2026-03-01, posted on
		// 2026-01-01 and 2026-02-01. January's row was re-dated to 2026-01-10
		// and February's row was deleted.
		function workedExample() {
			const s = schedule();
			record(s.id, "2026-01-01", "posted");
			record(s.id, "2026-02-01", "posted");
			const january = postedRow(s.id, "2026-01-10");
			return { s, january };
		}

		it("pairs against all rows, so an earlier re-dated row never pays a later date", () => {
			const { s } = workedExample();
			const recorded = loadRecordedOccurrences(db, [s], {
				after: "2026-01-15",
			});
			expect(recorded.resolvedDates(s.id).has("2026-02-01")).toBe(false);
			expect(recorded.stateOf(s.id, "2026-02-01")).toEqual({ kind: "open" });
		});

		it("throws RangeError for a date on or before `after`", () => {
			const { s } = workedExample();
			const recorded = loadRecordedOccurrences(db, [s], {
				after: "2026-01-15",
			});
			expect(() => recorded.stateOf(s.id, "2026-01-01")).toThrow(RangeError);
			expect(() => recorded.stateOf(s.id, "2026-01-15")).toThrow(RangeError);
		});

		it("answers for earlier dates without `after`", () => {
			const { s, january } = workedExample();
			const state = stateOf(s, "2026-01-01");
			expect(state.kind).toBe("posted");
			expect(rowIdOf(state)).toBe(january);
		});

		it("excludes earlier resolved dates", () => {
			const s = schedule();
			record(s.id, "2026-01-01", "skipped");
			record(s.id, "2026-02-01", "posted");
			postedRow(s.id, "2026-02-01");
			record(s.id, "2026-04-01", "skipped");
			const recorded = loadRecordedOccurrences(db, [s], {
				after: "2026-01-31",
			});
			expect(recorded.resolvedDates(s.id)).toEqual(
				new Set(["2026-02-01", "2026-04-01"]),
			);
		});
	});

	it("throws for a schedule it was not loaded with", () => {
		const s = schedule();
		expect(() =>
			loadRecordedOccurrences(db, []).stateOf(s.id, "2026-04-01"),
		).toThrow();
	});
});

describe("resolveMonth and resolveOccurrence", () => {
	let db: ReturnType<typeof createTestDb>;
	let schedules: ScheduledTransactionService;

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
			.values({ id: "budget", name: "Budget", createdBy: "u" })
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: "checking",
				budgetId: "budget",
				name: "Checking",
				type: "checking",
			})
			.run();
		db.insert(schema.payee)
			.values({ id: "gym", budgetId: "budget", name: "Gym" })
			.run();
		schedules = new ScheduledTransactionService(db);
	});

	/** A monthly bill to the Gym for -50, next due on `nextDate`. */
	function schedule(
		nextDate: Day,
		input: Partial<CreateScheduledInput> = {},
	): OccurrenceSchedule {
		const { id } = schedules.create("budget", {
			accountId: "checking",
			frequency: "monthly",
			nextDate,
			amount: -50,
			payeeId: "gym",
			autoPost: false,
			...input,
		});
		return load(id);
	}

	function load(id: string): OccurrenceSchedule {
		return db
			.select()
			.from(schema.scheduledTransaction)
			.where(eq(schema.scheduledTransaction.id, id))
			.get() as OccurrenceSchedule;
	}

	/** A confirmed, unlinked Gym row for -50 in Checking. */
	function ledgerRow(
		date: Day,
		values: Partial<typeof schema.transaction.$inferInsert> = {},
	): string {
		const id = generateId();
		db.insert(schema.transaction)
			.values({
				id,
				accountId: "checking",
				payeeId: "gym",
				date,
				amount: -50,
				cleared: true,
				...values,
			})
			.run();
		return id;
	}

	function monthStates(month: string) {
		return resolveMonth(db, "budget", month).map(
			({ schedule, dueDate, state }) => ({
				scheduleId: schedule.id,
				dueDate,
				kind: state.kind,
				via: "via" in state ? state.via : null,
				rowId: "row" in state ? state.row.id : null,
			}),
		);
	}

	it("resolves an occurrence automatically via transaction_match", () => {
		const bill = schedule("2026-05-10");
		const matched = ledgerRow("2026-05-11", { matchState: "matched" });

		expect(monthStates("2026-05")).toEqual([
			{
				scheduleId: bill.id,
				dueDate: "2026-05-10",
				kind: "auto",
				via: "transaction_match",
				rowId: matched,
			},
		]);
		expect(resolveOccurrence(db, "budget", bill, "2026-05-10")).toMatchObject({
			kind: "auto",
			via: "transaction_match",
			row: { id: matched },
		});
	});

	it("resolves an occurrence automatically via payee", () => {
		const bill = schedule("2026-05-10");
		const row = ledgerRow("2026-05-15", { amount: -55 });

		expect(monthStates("2026-05")).toEqual([
			{
				scheduleId: bill.id,
				dueDate: "2026-05-10",
				kind: "auto",
				via: "payee",
				rowId: row,
			},
		]);
		expect(resolveOccurrence(db, "budget", bill, "2026-05-10")).toMatchObject({
			kind: "auto",
			via: "payee",
			row: { id: row },
		});
	});

	it("agrees with resolveMonth for every occurrence of the month", () => {
		const weekly = schedule("2026-05-04", { frequency: "weekly" });
		const other = schedule("2026-05-20", { amount: -80 });
		// 05-04 is entered (posted), 05-11 is skipped, 05-18 is linked, 05-25 is
		// paid by a Payee row; `other` on 05-20 stays open.
		schedules.postOccurrence("budget", weekly.id, "2026-05-04");
		schedules.skipOccurrence("budget", weekly.id, "2026-05-11");
		const linked = ledgerRow("2026-05-17");
		schedules.linkOccurrence(
			"budget",
			weekly.id,
			"2026-05-18",
			linked,
			"editor",
		);
		ledgerRow("2026-05-26");

		const resolved = resolveMonth(db, "budget", "2026-05");
		expect(resolved.map(({ dueDate, state }) => [dueDate, state.kind])).toEqual(
			[
				["2026-05-04", "posted"],
				["2026-05-11", "skipped"],
				["2026-05-18", "linked"],
				["2026-05-20", "open"],
				["2026-05-25", "auto"],
			],
		);
		for (const { schedule: s, dueDate, state } of resolved) {
			const current = s.id === weekly.id ? load(weekly.id) : load(other.id);
			expect(resolveOccurrence(db, "budget", current, dueDate)).toEqual(state);
		}
	});

	describe("worked example: global matching, not a per-occurrence check", () => {
		// Two Active monthly schedules A and B in Checking, both -50 to the Gym;
		// A is due 2026-05-10 and B 2026-05-12. The only matching row is one
		// confirmed, unlinked -50 Gym row on 2026-05-10. A per-occurrence check
		// would let that row pay both.
		function workedExample() {
			const a = schedule("2026-05-10");
			const b = schedule("2026-05-12");
			const row = ledgerRow("2026-05-10");
			return { a, b, row };
		}

		it("gives the row to A only, in resolveMonth and resolveOccurrence alike", () => {
			const { a, b, row } = workedExample();

			expect(monthStates("2026-05")).toEqual(
				[
					{
						scheduleId: a.id,
						dueDate: "2026-05-10",
						kind: "auto",
						via: "payee",
						rowId: row,
					},
					{
						scheduleId: b.id,
						dueDate: "2026-05-12",
						kind: "open",
						via: null,
						rowId: null,
					},
				].sort(
					(x, y) =>
						x.dueDate.localeCompare(y.dueDate) ||
						x.scheduleId.localeCompare(y.scheduleId),
				),
			);
			expect(resolveOccurrence(db, "budget", a, "2026-05-10")).toMatchObject({
				kind: "auto",
				via: "payee",
				row: { id: row },
			});
			expect(resolveOccurrence(db, "budget", b, "2026-05-12")).toEqual({
				kind: "open",
			});
		});

		it("lets Enter Now post B but refuses A as already paid", () => {
			const { a, b } = workedExample();

			expect(() =>
				schedules.postOccurrence("budget", a.id, "2026-05-10"),
			).toThrow(
				expect.objectContaining({
					status: 409,
					message:
						"Scheduled occurrence is already paid by a transaction. Refresh and try again.",
				}),
			);
			expect(
				schedules.postOccurrence("budget", b.id, "2026-05-12"),
			).toMatchObject({ nextDate: "2026-06-12", completed: false });
		});
	});

	it("worked example: a posted row re-dated far outside its month is Missed in getMonth, yet stateOf and Enter Now say posted", () => {
		const { id } = schedule("2026-03-20");
		const { transactionId } = schedules.postOccurrence(
			"budget",
			id,
			"2026-03-20",
		);
		// More than two weeks past the end of March, so `resolveMonth` doesn't
		// load it, while the recorded tier pairs against all of the rows.
		db.update(schema.transaction)
			.set({ date: "2026-04-25" })
			.where(eq(schema.transaction.id, transactionId))
			.run();
		const bill = load(id);

		expect(
			new RecurringService(db).getMonth(
				"budget",
				"2026-03",
				new Date("2026-05-01T12:00:00Z"),
			).occurrences,
		).toMatchObject([
			{ dueDate: "2026-03-20", status: "missed", resolution: null },
		]);
		const posted = { kind: "posted", row: { id: transactionId } };
		expect(
			loadRecordedOccurrences(db, [bill]).stateOf(id, "2026-03-20"),
		).toMatchObject(posted);
		expect(resolveOccurrence(db, "budget", bill, "2026-03-20")).toMatchObject(
			posted,
		);
		expect(() => schedules.postOccurrence("budget", id, "2026-03-20")).toThrow(
			expect.objectContaining({
				status: 409,
				message: "Scheduled occurrence has already been posted",
			}),
		);
	});

	describe("worked example: a Payee row dated 3 days after an open due date", () => {
		it("pays the occurrence via payee, and Enter Now is refused", () => {
			const bill = schedule("2026-05-10");
			const row = ledgerRow("2026-05-13");

			expect(monthStates("2026-05")).toEqual([
				{
					scheduleId: bill.id,
					dueDate: "2026-05-10",
					kind: "auto",
					via: "payee",
					rowId: row,
				},
			]);
			expect(resolveOccurrence(db, "budget", bill, "2026-05-10")).toMatchObject(
				{ kind: "auto", via: "payee", row: { id: row } },
			);
			expect(() =>
				schedules.postOccurrence("budget", bill.id, "2026-05-10"),
			).toThrow(
				expect.objectContaining({
					status: 409,
					message:
						"Scheduled occurrence is already paid by a transaction. Refresh and try again.",
				}),
			);
		});

		it("leaves the occurrence open when the row pays another schedule better", () => {
			const bill = schedule("2026-05-10");
			// Farther from the row than `bill` is, but the row has its exact amount.
			const better = schedule("2026-05-17", { amount: -80 });
			const row = ledgerRow("2026-05-13", { amount: -80 });

			expect(monthStates("2026-05")).toEqual([
				{
					scheduleId: bill.id,
					dueDate: "2026-05-10",
					kind: "open",
					via: null,
					rowId: null,
				},
				{
					scheduleId: better.id,
					dueDate: "2026-05-17",
					kind: "auto",
					via: "payee",
					rowId: row,
				},
			]);
			expect(resolveOccurrence(db, "budget", bill, "2026-05-10")).toEqual({
				kind: "open",
			});
		});
	});

	describe("cost", () => {
		/** How many statements are prepared while `fn` runs. */
		function statementsDuring(fn: () => void): number {
			const prepare = vi.spyOn(Database.prototype, "prepare");
			try {
				fn();
				return prepare.mock.calls.length;
			} finally {
				prepare.mockRestore();
			}
		}
		/** What the recorded tier alone costs for the occurrence. */
		function recordedTierCost(s: OccurrenceSchedule, date: Day): number {
			return statementsDuring(() => {
				loadRecordedOccurrences(db, [s]).stateOf(s.id, date);
			});
		}

		it("skips month matching when the recorded state is not open", () => {
			const weekly = schedule("2026-05-04", { frequency: "weekly" });
			schedules.skipOccurrence("budget", weekly.id, "2026-05-11");
			const current = load(weekly.id);
			expect(current.nextDate).toBe("2026-05-04");

			let state: unknown;
			const cost = statementsDuring(() => {
				state = resolveOccurrence(db, "budget", current, "2026-05-11");
			});
			expect(state).toEqual({ kind: "skipped" });
			expect(cost).toBe(recordedTierCost(current, "2026-05-11"));
			expect(() =>
				schedules.postOccurrence("budget", weekly.id, "2026-05-11"),
			).toThrow(
				expect.objectContaining({
					status: 409,
					message: "Scheduled occurrence has been skipped",
				}),
			);
		});

		it("runs month matching when the recorded state is open", () => {
			const bill = schedule("2026-05-10");
			const cost = statementsDuring(() => {
				resolveOccurrence(db, "budget", bill, "2026-05-10");
			});
			expect(cost).toBeGreaterThan(recordedTierCost(bill, "2026-05-10"));
		});
	});
});
