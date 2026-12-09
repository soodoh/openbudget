import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import {
	pruneSyncTombstones,
	startSyncTombstonePruning,
} from "@/lib/services/sync-tombstone-pruning";
import { createTestDb } from "../test-utils";

type Db = BunSQLiteDatabase<typeof schema>;

const NOW = new Date("2026-12-10T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

function seedBudget(db: Db, id: string, minRetainedRevision = 0) {
	db.insert(schema.budget)
		.values({ id, name: id, createdBy: "owner", minRetainedRevision })
		.run();
}

function tombstone(
	db: Db,
	budgetId: string,
	entityId: string,
	deletedRevision: number,
	deletedAt: Date,
) {
	db.insert(schema.syncTombstone)
		.values({
			id: `${budgetId}-${entityId}`,
			budgetId,
			entityType: "transaction",
			entityId,
			deletedRevision,
			deletedAt,
		})
		.run();
}

function budgetState(db: Db, budgetId: string) {
	const row = db
		.select({
			revision: schema.budget.revision,
			minRetainedRevision: schema.budget.minRetainedRevision,
		})
		.from(schema.budget)
		.where(eq(schema.budget.id, budgetId))
		.get();
	const remaining = db
		.select({ entityId: schema.syncTombstone.entityId })
		.from(schema.syncTombstone)
		.where(eq(schema.syncTombstone.budgetId, budgetId))
		.all()
		.map(({ entityId }) => entityId)
		.sort();
	return { ...row, remaining };
}

describe("pruneSyncTombstones", () => {
	let db: Db;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
	});

	afterEach(() => vi.useRealTimers());

	it("removes tombstones older than 90 days and expires cursors up to the newest one removed", () => {
		seedBudget(db, "home");
		tombstone(db, "home", "old-1", 4, daysAgo(200));
		tombstone(db, "home", "old-2", 9, daysAgo(91));
		tombstone(db, "home", "edge", 11, daysAgo(90));
		tombstone(db, "home", "recent", 15, daysAgo(3));

		expect(pruneSyncTombstones(db, NOW)).toEqual({ pruned: 2 });

		expect(budgetState(db, "home")).toEqual({
			revision: 0,
			minRetainedRevision: 9,
			remaining: ["edge", "recent"],
		});
	});

	it("is a no-op when run again", () => {
		seedBudget(db, "home");
		tombstone(db, "home", "old", 9, daysAgo(120));
		tombstone(db, "home", "recent", 15, daysAgo(3));
		pruneSyncTombstones(db, NOW);
		const first = budgetState(db, "home");

		expect(pruneSyncTombstones(db, NOW)).toEqual({ pruned: 0 });

		expect(budgetState(db, "home")).toEqual(first);
	});

	it("advances each Budget separately and never lowers its cursor floor", () => {
		seedBudget(db, "home", 30);
		seedBudget(db, "office");
		seedBudget(db, "untouched", 7);
		tombstone(db, "home", "old", 12, daysAgo(100));
		tombstone(db, "office", "old", 21, daysAgo(100));
		tombstone(db, "untouched", "recent", 25, daysAgo(1));

		pruneSyncTombstones(db, NOW);

		expect(budgetState(db, "home").minRetainedRevision).toBe(30);
		expect(budgetState(db, "office").minRetainedRevision).toBe(21);
		expect(budgetState(db, "untouched")).toEqual({
			revision: 0,
			minRetainedRevision: 7,
			remaining: ["recent"],
		});
	});

	it("prunes on start and then on every interval until stopped", () => {
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
		seedBudget(db, "home");
		tombstone(db, "home", "old", 4, daysAgo(91));
		tombstone(db, "home", "aging", 8, daysAgo(89));

		const stop = startSyncTombstonePruning(db, DAY_MS);
		try {
			expect(budgetState(db, "home").remaining).toEqual(["aging"]);
			vi.advanceTimersByTime(DAY_MS);
			expect(budgetState(db, "home").remaining).toEqual(["aging"]);
			vi.advanceTimersByTime(DAY_MS);
			expect(budgetState(db, "home")).toMatchObject({
				minRetainedRevision: 8,
				remaining: [],
			});
		} finally {
			stop();
		}
		expect(vi.getTimerCount()).toBe(0);
	});
});
