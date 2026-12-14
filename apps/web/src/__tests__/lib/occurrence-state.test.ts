import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { Day } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import {
	loadRecordedOccurrences,
	type OccurrenceSchedule,
} from "@/lib/services/occurrence-state";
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
