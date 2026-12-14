import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { Day, ScheduledOccurrenceStatus } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import {
	loadRecordedOccurrences,
	type OccurrenceSchedule,
} from "@/lib/services/occurrence-state";
import { createTestDb } from "../test-utils";

describe("Occurrence State: recorded tier", () => {
	let db: ReturnType<typeof createTestDb>;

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
			.values([
				{
					id: "checking",
					budgetId: "budget",
					name: "Checking",
					type: "checking",
				},
				{ id: "savings", budgetId: "budget", name: "Savings", type: "savings" },
			])
			.run();
		db.insert(schema.payee)
			.values({ id: "landlord", budgetId: "budget", name: "Landlord" })
			.run();
	});

	/** A monthly schedule on the 20th whose next occurrence is 2026-03-20. */
	function schedule(
		values: Partial<typeof schema.scheduledTransaction.$inferInsert> = {},
	): string {
		const id = generateId();
		db.insert(schema.scheduledTransaction)
			.values({
				id,
				accountId: "checking",
				frequency: "monthly",
				nextDate: "2026-03-20",
				amount: -1_000,
				payeeId: "landlord",
				autoPost: false,
				...values,
			})
			.run();
		return id;
	}

	function ledgerRow(
		date: Day,
		values: Partial<typeof schema.transaction.$inferInsert> = {},
	): string {
		const id = generateId();
		db.insert(schema.transaction)
			.values({
				id,
				accountId: "checking",
				date,
				amount: -1_000,
				payeeId: "landlord",
				reviewStatus: "reviewed",
				...values,
			})
			.run();
		return id;
	}

	function record(
		scheduleId: string,
		date: Day,
		status: ScheduledOccurrenceStatus,
		linkedTransactionId: string | null = null,
	): void {
		db.insert(schema.scheduledTransactionOccurrence)
			.values({
				scheduledTransactionId: scheduleId,
				occurrenceDate: date,
				status,
				linkedTransactionId,
			})
			.run();
	}

	/** Records a post for `date` with a live ledger row dated `rowDate`. */
	function post(scheduleId: string, date: Day, rowDate: Day = date): string {
		record(scheduleId, date, "posted");
		return ledgerRow(rowDate, { scheduledTransactionId: scheduleId });
	}

	function setRow(
		id: string,
		values: Partial<typeof schema.transaction.$inferInsert>,
	): void {
		db.update(schema.transaction)
			.set(values)
			.where(eq(schema.transaction.id, id))
			.run();
	}

	function deleteRow(id: string): void {
		db.delete(schema.transaction).where(eq(schema.transaction.id, id)).run();
	}

	function allSchedules(): OccurrenceSchedule[] {
		return db.select().from(schema.scheduledTransaction).all();
	}

	function load(options?: { after?: Day }) {
		return loadRecordedOccurrences(db, allSchedules(), options);
	}

	describe("open", () => {
		it("is open for an upcoming occurrence with no record", () => {
			const id = schedule();
			expect(load().stateOf(id, "2026-03-20")).toEqual({ kind: "open" });
			expect(load().stateOf(id, "2026-04-20")).toEqual({ kind: "open" });
		});

		it("is open for an orphaned post whose ledger row was deleted", () => {
			const id = schedule();
			deleteRow(post(id, "2026-02-20"));

			const recorded = load();
			expect(recorded.stateOf(id, "2026-02-20")).toEqual({ kind: "open" });
			expect([...recorded.resolvedDates(id)]).toEqual([]);
			expect(recorded.resolutions(id)).toEqual([]);
		});

		it("is open for a Link whose transaction is hidden or deleted", () => {
			const id = schedule();
			const hidden = ledgerRow("2026-02-21");
			const deleted = ledgerRow("2026-01-21");
			record(id, "2026-02-20", "linked", hidden);
			record(id, "2026-01-20", "linked", deleted);
			setRow(hidden, { isHidden: true });
			deleteRow(deleted);

			const recorded = load();
			expect(recorded.stateOf(id, "2026-02-20")).toEqual({ kind: "open" });
			expect(recorded.stateOf(id, "2026-01-20")).toEqual({ kind: "open" });
			expect([...recorded.resolvedDates(id)]).toEqual([]);
			expect(recorded.resolutions(id)).toEqual([]);
		});

		it("is open for a post whose ledger row is hidden", () => {
			const id = schedule();
			setRow(post(id, "2026-02-20"), { isHidden: true });

			const recorded = load();
			expect(recorded.stateOf(id, "2026-02-20")).toEqual({ kind: "open" });
			expect([...recorded.resolvedDates(id)]).toEqual([]);
		});
	});

	describe("posted", () => {
		it("is posted with the ledger row on the occurrence's own date", () => {
			const id = schedule();
			const row = post(id, "2026-02-20");

			const recorded = load();
			expect(recorded.stateOf(id, "2026-02-20")).toMatchObject({
				kind: "posted",
				row: { id: row, date: "2026-02-20", amount: -1_000 },
			});
			expect([...recorded.resolvedDates(id)]).toEqual(["2026-02-20"]);
		});

		it("stays posted after the ledger row is re-dated", () => {
			const id = schedule();
			const row = post(id, "2026-02-20", "2026-02-26");

			expect(load().stateOf(id, "2026-02-20")).toMatchObject({
				kind: "posted",
				row: { id: row, date: "2026-02-26" },
			});
		});

		it("pairs against every visible row of the schedule, however far it was re-dated", () => {
			const id = schedule();
			const row = post(id, "2025-06-20", "2026-03-01");

			expect(load().stateOf(id, "2025-06-20")).toMatchObject({
				kind: "posted",
				row: { id: row },
			});
		});

		it("lists one resolution per date when two rows share one, preferring the row on its own date", () => {
			const id = schedule();
			// A row of the schedule with no recorded occurrence of its own, so it
			// falls back to the nearest post. Dated before the post's own row, so
			// only the own-date preference keeps that row.
			ledgerRow("2026-02-16", { scheduledTransactionId: id });
			const onDate = post(id, "2026-02-20");

			const recorded = load();
			expect(recorded.stateOf(id, "2026-02-20")).toMatchObject({
				kind: "posted",
				row: { id: onDate },
			});
			expect(
				recorded.resolutions(id).map(({ date, state }) => [date, state.row.id]),
			).toEqual([["2026-02-20", onDate]]);
		});

		it("runs the worked example: a re-dated post and a row moved onto its date each resolve one occurrence", () => {
			const id = schedule();
			// Posted for 2026-02-20, then re-dated to the 24th.
			const february = post(id, "2026-02-20", "2026-02-24");
			// Posted for 2026-01-20, then re-dated onto 2026-02-20.
			const january = post(id, "2026-01-20", "2026-02-20");

			// Pairing is by date: nothing records which post a row was entered for,
			// so the row on 2026-02-20 keeps that occurrence and the re-dated row
			// takes the only post left without a row on its own date.
			const recorded = load();
			expect(recorded.stateOf(id, "2026-02-20")).toMatchObject({
				kind: "posted",
				row: { id: january, date: "2026-02-20" },
			});
			expect(recorded.stateOf(id, "2026-01-20")).toMatchObject({
				kind: "posted",
				row: { id: february, date: "2026-02-24" },
			});
			expect(
				recorded.resolutions(id).map(({ date, state }) => [date, state.row.id]),
			).toEqual([
				["2026-02-20", january],
				["2026-01-20", february],
			]);
		});

		it("keeps a stale post whose ledger row is still live as posted", () => {
			// Posted ahead on the old cadence (the 15th), then moved to the 20th.
			const id = schedule();
			const row = post(id, "2026-04-15");

			const recorded = load();
			expect(recorded.stateOf(id, "2026-04-15")).toMatchObject({
				kind: "posted",
				row: { id: row },
			});
			expect([...recorded.resolvedDates(id)]).toEqual(["2026-04-15"]);
			expect(recorded.resolutions(id).map(({ date }) => date)).toEqual([
				"2026-04-15",
			]);
		});

		it("drops a stale post whose ledger row is gone to off_schedule", () => {
			const id = schedule();
			deleteRow(post(id, "2026-04-15"));

			expect(load().stateOf(id, "2026-04-15")).toEqual({
				kind: "off_schedule",
			});
		});
	});

	describe("skipped", () => {
		it("is skipped for a recorded Skip", () => {
			const id = schedule();
			record(id, "2026-04-20", "skipped");
			record(id, "2026-02-20", "skipped");

			const recorded = load();
			expect(recorded.stateOf(id, "2026-04-20")).toEqual({ kind: "skipped" });
			expect(recorded.stateOf(id, "2026-02-20")).toEqual({ kind: "skipped" });
			expect([...recorded.resolvedDates(id)].sort()).toEqual([
				"2026-02-20",
				"2026-04-20",
			]);
			expect(recorded.resolutions(id)).toEqual([]);
		});

		it("is off_schedule for a stale Skip", () => {
			const id = schedule();
			record(id, "2026-05-15", "skipped");

			const recorded = load();
			expect(recorded.stateOf(id, "2026-05-15")).toEqual({
				kind: "off_schedule",
			});
			expect([...recorded.resolvedDates(id)]).toEqual([]);
		});
	});

	describe("linked", () => {
		it("is linked with the live transaction it holds", () => {
			const id = schedule();
			const linked = ledgerRow("2026-04-18", { payeeId: null });
			record(id, "2026-04-20", "linked", linked);

			const recorded = load();
			expect(recorded.stateOf(id, "2026-04-20")).toMatchObject({
				kind: "linked",
				row: { id: linked, date: "2026-04-18" },
			});
			expect([...recorded.resolvedDates(id)]).toEqual(["2026-04-20"]);
			expect(
				recorded.resolutions(id).map(({ date, state }) => [date, state.kind]),
			).toEqual([["2026-04-20", "linked"]]);
		});

		it("is off_schedule for a stale Link", () => {
			const id = schedule();
			record(id, "2026-05-15", "linked", ledgerRow("2026-05-15"));

			const recorded = load();
			expect(recorded.stateOf(id, "2026-05-15")).toEqual({
				kind: "off_schedule",
			});
			expect([...recorded.resolvedDates(id)]).toEqual([]);
			expect(recorded.resolutions(id)).toEqual([]);
		});
	});

	it("is off_schedule for a date off the cadence with no record", () => {
		const id = schedule();
		const recorded = load();
		expect(recorded.stateOf(id, "2026-04-15")).toEqual({
			kind: "off_schedule",
		});
		expect(recorded.stateOf(id, "2026-03-19")).toEqual({
			kind: "off_schedule",
		});
	});

	it("lists resolutions newest first across posted and linked occurrences", () => {
		const id = schedule();
		post(id, "2026-01-20");
		record(id, "2026-02-20", "linked", ledgerRow("2026-02-19"));
		post(id, "2026-04-20");
		record(id, "2026-05-20", "skipped");

		expect(
			load()
				.resolutions(id)
				.map(({ date, state }) => [date, state.kind]),
		).toEqual([
			["2026-04-20", "posted"],
			["2026-02-20", "linked"],
			["2026-01-20", "posted"],
		]);
	});

	it("keeps each schedule's occurrences apart", () => {
		const rent = schedule();
		const savings = schedule({ accountId: "savings" });
		post(rent, "2026-02-20");
		// Its own post has no row; the other schedule's row never pays it.
		record(savings, "2026-02-20", "posted");

		const recorded = load();
		expect(recorded.stateOf(rent, "2026-02-20").kind).toBe("posted");
		expect(recorded.stateOf(savings, "2026-02-20")).toEqual({ kind: "open" });
		expect([...recorded.resolvedDates(savings)]).toEqual([]);
	});

	describe("the after bound", () => {
		it("answers only for dates after it", () => {
			const id = schedule();
			post(id, "2026-02-20");
			record(id, "2026-03-20", "skipped");
			// A re-dated post before the bound still claims its own occurrence.
			post(id, "2026-01-20", "2026-03-25");
			const row = post(id, "2026-04-20", "2026-04-22");

			const recorded = load({ after: "2026-03-19" });
			expect([...recorded.resolvedDates(id)].sort()).toEqual([
				"2026-03-20",
				"2026-04-20",
			]);
			expect(recorded.stateOf(id, "2026-04-20")).toMatchObject({
				kind: "posted",
				row: { id: row },
			});
			expect(recorded.resolutions(id).map(({ date }) => date)).toEqual([
				"2026-04-20",
			]);
		});

		it("throws a RangeError for a date on or before it", () => {
			const id = schedule();
			const recorded = load({ after: "2026-03-19" });
			expect(() => recorded.stateOf(id, "2026-03-19")).toThrow(RangeError);
			expect(() => recorded.stateOf(id, "2026-02-20")).toThrow(RangeError);
			expect(recorded.stateOf(id, "2026-03-20")).toEqual({ kind: "open" });
		});
	});

	it("never treats a Paused or Ended schedule's records as stale", () => {
		const paused = schedule({ status: "paused" });
		const ended = schedule({ status: "ended" });
		for (const id of [paused, ended]) {
			record(id, "2026-05-15", "skipped");
			record(id, "2026-06-15", "linked", ledgerRow("2026-06-15"));
			post(id, "2026-04-15");
			deleteRow(post(id, "2026-07-15"));
		}

		const recorded = load();
		for (const id of [paused, ended]) {
			expect(recorded.stateOf(id, "2026-05-15")).toEqual({ kind: "skipped" });
			expect(recorded.stateOf(id, "2026-06-15").kind).toBe("linked");
			expect(recorded.stateOf(id, "2026-04-15").kind).toBe("posted");
			expect(recorded.stateOf(id, "2026-07-15")).toEqual({ kind: "open" });
		}
	});
});
