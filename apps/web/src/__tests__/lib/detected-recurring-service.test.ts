import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { DetectedRecurringService } from "@/lib/services/detected-recurring-service";
import { ServiceError } from "@/lib/services/payee-service";
import { RecurringDetectionService } from "@/lib/services/recurring-detection-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { createTestDb, rowCounts } from "../test-utils";

/** Noon UTC on 2026-03-15: "today" unless a test says otherwise. */
const NOW = new Date("2026-03-15T12:00:00Z");

const APPLE_299 = '["apple","monthly","-299"]';
const APPLE_999 = '["apple","monthly","-999"]';
const APPLE_499 = '["apple","monthly","-499"]';

describe("DetectedRecurringService", () => {
	let db: ReturnType<typeof createTestDb>;
	let detection: RecurringDetectionService;
	let actions: DetectedRecurringService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values([
				{ id: "u", name: "User", email: "u@example.com", emailVerified: false },
				{
					id: "v",
					name: "Other",
					email: "v@example.com",
					emailVerified: false,
				},
			])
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
				{ id: "power", budgetId: "budget", name: "City Power" },
				{ id: "gym", budgetId: "budget", name: "Gym" },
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
		actions = new DetectedRecurringService(db);
	});

	function rows(
		dates: string[],
		values: {
			amount: number;
			categoryId?: string;
			accountId?: string;
			payeeId?: string;
		},
	): void {
		for (const date of dates) {
			db.insert(schema.transaction)
				.values({
					id: generateId(),
					accountId: "checking",
					payeeId: "apple",
					cleared: true,
					reviewStatus: "reviewed",
					date,
					...values,
				})
				.run();
		}
	}

	/** The worked example's Apple $2.99 stream on the 3rd and $9.99 on the 10th. */
	function seedApple(): void {
		rows(["2025-12-03", "2026-01-03", "2026-02-03", "2026-03-03"], {
			amount: -299,
			categoryId: "subscriptions",
		});
		rows(["2026-01-10", "2026-02-10", "2026-03-10"], { amount: -999 });
	}

	function detectedKeys(now = NOW): string[] {
		return detection.detect("budget", now).map(({ patternKey }) => patternKey);
	}

	function dismiss(
		patternKey: string,
		role: BudgetRole = "editor",
		user = "u",
		now = NOW,
	) {
		return actions.dismiss("budget", { patternKey }, role, user, now);
	}

	describe("dismiss", () => {
		it("hides the pattern from detection for good, in a new session too", () => {
			seedApple();
			expect(detectedKeys()).toEqual([APPLE_299, APPLE_999]);

			dismiss(APPLE_299);

			expect(detectedKeys()).toEqual([APPLE_999]);
			const freshSession = new RecurringDetectionService(db);
			expect(
				freshSession.detect("budget", NOW).map((c) => c.patternKey),
			).toEqual([APPLE_999]);
		});

		it("is idempotent, even from another user", () => {
			seedApple();
			dismiss(APPLE_299);

			expect(() => dismiss(APPLE_299)).not.toThrow();
			expect(() => dismiss(APPLE_299, "owner", "v")).not.toThrow();

			expect(detectedKeys()).toEqual([APPLE_999]);
		});

		it("worked example: a 5th $2.99 charge does not bring it back, a new $4.99 stream is still detected", () => {
			seedApple();
			dismiss(APPLE_299);

			rows(["2026-04-03"], { amount: -299 });
			rows(["2026-02-20", "2026-03-20", "2026-04-20"], { amount: -499 });
			const april = new Date("2026-04-25T12:00:00Z");

			const keys = detectedKeys(april);

			expect(keys).not.toContain(APPLE_299);
			expect(keys).toContain(APPLE_499);
		});

		it("dismisses only the budget it was made in", () => {
			seedApple();
			for (const date of ["2026-01-03", "2026-02-03", "2026-03-03"]) {
				db.insert(schema.transaction)
					.values({
						id: generateId(),
						accountId: "other-checking",
						payeeId: "other-apple",
						date,
						amount: -299,
					})
					.run();
			}

			dismiss(APPLE_299);

			expect(
				detection.detect("other", NOW).map(({ patternKey }) => patternKey),
			).toEqual([APPLE_299]);
		});

		it("rejects a pattern that is not detected with 404", () => {
			seedApple();

			expect(() => dismiss('["netflix","monthly","-1599"]')).toThrow(
				expect.objectContaining({ status: 404 }),
			);
		});

		it("rejects a Viewer with 403 and writes nothing", () => {
			seedApple();
			const before = rowCounts(db);

			expect(() => dismiss(APPLE_299, "viewer")).toThrow(
				expect.objectContaining({ status: 403 }),
			);

			expect(rowCounts(db)).toEqual(before);
			expect(detectedKeys()).toEqual([APPLE_299, APPLE_999]);
		});
	});

	describe("promote", () => {
		function promote(
			patternKey: string,
			input: { frequency?: "monthly" | "biweekly"; autoPost?: boolean } = {},
			role: BudgetRole = "editor",
		) {
			return actions.promote(
				"budget",
				{ patternKey, frequency: "monthly", autoPost: true, ...input },
				role,
				"u",
				NOW,
			);
		}

		it("creates one Scheduled Transaction from the candidate and drops it from detection", () => {
			seedApple();

			const created = promote(APPLE_299);

			expect(created).toMatchObject({
				accountId: "checking",
				payeeId: "apple",
				categoryId: "subscriptions",
				amount: -299,
				frequency: "monthly",
				autoPost: true,
				status: "active",
				nextDate: "2026-04-03",
			});
			expect(new ScheduledTransactionService(db).list("budget")).toHaveLength(
				1,
			);
			expect(detectedKeys()).toEqual([APPLE_999]);
		});

		it("honours an edited frequency and autoPost", () => {
			seedApple();

			const created = promote(APPLE_999, {
				frequency: "biweekly",
				autoPost: false,
			});

			expect(created).toMatchObject({
				amount: -999,
				frequency: "biweekly",
				autoPost: false,
				// Two weeks on from the 10th, then the first one after today.
				nextDate: "2026-03-24",
			});
			expect(detectedKeys()).toEqual([APPLE_299]);
			expect(() => promote(APPLE_999)).toThrow(
				expect.objectContaining({ status: 404 }),
			);
		});

		it("drops a varying-amount stream out of detection once promoted, on another frequency too", () => {
			rows(["2026-01-06", "2026-02-05", "2026-03-05"], {
				amount: -9_830,
				payeeId: "power",
			});
			// Same Payee, so the varying stream is its three leftovers.
			db.update(schema.transaction)
				.set({ amount: -12_004 })
				.where(eq(schema.transaction.date, "2026-02-05"))
				.run();
			db.update(schema.transaction)
				.set({ amount: -4_512 })
				.where(eq(schema.transaction.date, "2026-03-05"))
				.run();
			const key = '["city power","monthly","-*"]';
			expect(detectedKeys()).toEqual([key]);

			const created = promote(key, { frequency: "biweekly", autoPost: false });

			expect(created).toMatchObject({
				payeeId: "power",
				amount: -4_512,
				frequency: "biweekly",
				autoPost: false,
			});
			expect(detectedKeys()).toEqual([]);
		});

		it("keeps a month-end stream on its day of month across a short month", () => {
			// Charged on the last day: Oct 31, Nov 30, Dec 31, Jan 31.
			rows(["2025-10-31", "2025-11-30", "2025-12-31", "2026-01-31"], {
				amount: -4_000,
				payeeId: "gym",
			});
			const february = new Date("2026-02-10T12:00:00Z");

			const created = actions.promote(
				"budget",
				{
					patternKey: '["gym","monthly","-4000"]',
					frequency: "monthly",
					autoPost: true,
				},
				"editor",
				"u",
				february,
			);

			expect(created).toMatchObject({
				nextDate: "2026-02-28",
				anchorDay: 31,
			});
		});

		it("creates only one schedule when the same pattern is promoted twice", () => {
			seedApple();
			promote(APPLE_299);

			expect(() => promote(APPLE_299)).toThrow(
				expect.objectContaining({ status: 404 }),
			);

			expect(new ScheduledTransactionService(db).list("budget")).toHaveLength(
				1,
			);
		});

		it("rejects a pattern that is not detected, or already dismissed, with 404", () => {
			seedApple();
			dismiss(APPLE_299);

			for (const key of [APPLE_299, '["netflix","monthly","-1599"]']) {
				expect(() => promote(key)).toThrow(
					expect.objectContaining({ status: 404 }),
				);
			}
			expect(new ScheduledTransactionService(db).list("budget")).toHaveLength(
				0,
			);
		});

		it("rejects a Viewer with 403 and writes nothing", () => {
			seedApple();
			const before = rowCounts(db);

			expect(() => promote(APPLE_299, {}, "viewer")).toThrow(ServiceError);

			expect(rowCounts(db)).toEqual(before);
		});
	});
});
