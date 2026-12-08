import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { readFlexBucketSuggestions } from "@/lib/services/forecast-fresh-start";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { createTestDb } from "../test-utils";

describe("Zero-Based → Forecast Fresh Start Flex Buckets", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let budgets: BudgetService;
	let userId: string;
	let sourceId: string;

	/**
	 * The ticket's worked example: Rent has a monthly scheduled bill,
	 * Insurance a yearly Target, Car Payment both, Dining neither.
	 */
	function seedSource(): void {
		sourceId = budgets.create(userId, {
			name: "Household",
			mode: "zero_based",
		}).id;
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: sourceId,
					name: "Checking",
					type: "checking",
					onBudget: true,
					sortOrder: 0,
				},
				{
					id: "card",
					budgetId: sourceId,
					name: "Sapphire",
					type: "credit_card",
					onBudget: true,
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "bills",
					budgetId: sourceId,
					name: "Bills",
					kind: "expense",
					sortOrder: 0,
				},
				{
					id: "everyday",
					budgetId: sourceId,
					name: "Everyday",
					kind: "expense",
					sortOrder: 1,
				},
				{
					id: "cc-group",
					budgetId: sourceId,
					name: "Credit Card Payments",
					kind: "cc_payment",
					sortOrder: 2,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "rent", groupId: "bills", name: "Rent", sortOrder: 0 },
				{ id: "insurance", groupId: "bills", name: "Insurance", sortOrder: 1 },
				{
					id: "car-payment",
					groupId: "bills",
					name: "Car Payment",
					sortOrder: 2,
				},
				{ id: "dining", groupId: "everyday", name: "Dining", sortOrder: 0 },
				{
					id: "cc-cat",
					groupId: "cc-group",
					name: "Sapphire",
					sortOrder: 0,
					linkedAccountId: "card",
				},
			])
			.run();
		db.insert(schema.target)
			.values([
				{
					id: "insurance-target",
					categoryId: "insurance",
					cadence: "yearly",
					rolloverBehavior: "set_aside",
					amount: 120000,
				},
				{
					id: "car-target",
					categoryId: "car-payment",
					cadence: "yearly",
					rolloverBehavior: "set_aside",
					amount: 600000,
				},
			])
			.run();
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "rent-bill",
					accountId: "checking",
					frequency: "monthly",
					nextDate: "2026-05-01",
					amount: -150000,
					categoryId: "rent",
				},
				{
					id: "car-bill",
					accountId: "checking",
					frequency: "monthly",
					nextDate: "2026-05-10",
					amount: -40000,
					categoryId: "car-payment",
				},
			])
			.run();
	}

	beforeEach(() => {
		db = createTestDb();
		budgets = new BudgetService(db);
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Owner",
				email: `${userId}@example.com`,
				emailVerified: false,
			})
			.run();
		seedSource();
	});

	it("suggests Fixed for a monthly scheduled outflow, Non-Monthly for a yearly Target, Fixed when both, and Flex otherwise", () => {
		expect(readFlexBucketSuggestions(db, sourceId, "owner")).toEqual([
			{
				categoryId: "rent",
				name: "Rent",
				groupName: "Bills",
				suggestedBucket: "fixed",
			},
			{
				categoryId: "insurance",
				name: "Insurance",
				groupName: "Bills",
				suggestedBucket: "non_monthly",
			},
			{
				categoryId: "car-payment",
				name: "Car Payment",
				groupName: "Bills",
				suggestedBucket: "fixed",
			},
			{
				categoryId: "dining",
				name: "Dining",
				groupName: "Everyday",
				suggestedBucket: "flex",
			},
		]);
	});

	it("suggests from balance Targets, custom Targets, and split lines, but not from inflows or non-monthly or paused schedules", () => {
		db.insert(schema.category)
			.values(
				["Gifts", "Repairs", "Utilities", "Refunds", "Gym", "Streaming"].map(
					(name, index) => ({
						id: name.toLowerCase(),
						groupId: "everyday",
						name,
						sortOrder: index + 1,
					}),
				),
			)
			.run();
		db.insert(schema.target)
			.values([
				{
					id: "gifts-target",
					categoryId: "gifts",
					cadence: "monthly",
					rolloverBehavior: "have_balance",
					amount: 50000,
				},
				{
					id: "repairs-target",
					categoryId: "repairs",
					cadence: "custom",
					rolloverBehavior: "set_aside",
					intervalCount: 3,
					intervalUnit: "months",
					amount: 30000,
				},
			])
			.run();
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "split-bill",
					accountId: "checking",
					frequency: "monthly",
					nextDate: "2026-05-20",
					amount: -20000,
					categoryId: null,
				},
				{
					id: "refund",
					accountId: "checking",
					frequency: "monthly",
					nextDate: "2026-05-02",
					amount: 5000,
					categoryId: "refunds",
				},
				{
					id: "gym-class",
					accountId: "checking",
					frequency: "weekly",
					nextDate: "2026-05-03",
					amount: -2000,
					categoryId: "gym",
				},
				{
					id: "streaming-bill",
					accountId: "checking",
					frequency: "monthly",
					nextDate: "2026-05-04",
					amount: -1500,
					categoryId: "streaming",
					status: "paused",
				},
			])
			.run();
		db.insert(schema.scheduledTransactionSplit)
			.values([
				{
					id: "split-utilities",
					scheduledTransactionId: "split-bill",
					categoryId: "utilities",
					amount: -15000,
				},
				{
					id: "split-dining",
					scheduledTransactionId: "split-bill",
					categoryId: null,
					amount: -5000,
				},
			])
			.run();

		expect(
			readFlexBucketSuggestions(db, sourceId, "owner")
				.filter(({ groupName }) => groupName === "Everyday")
				.map(({ name, suggestedBucket }) => [name, suggestedBucket]),
		).toEqual([
			["Dining", "flex"],
			["Gifts", "non_monthly"],
			["Repairs", "non_monthly"],
			["Utilities", "fixed"],
			["Refunds", "flex"],
			["Gym", "flex"],
			["Streaming", "flex"],
		]);
	});

	it("rejects suggestions for a budget already in Forecast Mode", () => {
		const forecast = budgets.create(userId, {
			name: "Forecast",
			mode: "forecast",
		});
		expect(() => readFlexBucketSuggestions(db, forecast.id, "owner")).toThrow(
			expect.objectContaining({ status: 422 }),
		);
	});

	it("lets only an Owner read Flex Bucket suggestions", () => {
		for (const role of ["editor", "viewer"] as const) {
			expect(() => readFlexBucketSuggestions(db, sourceId, role)).toThrow(
				expect.objectContaining({ status: 403 }),
			);
		}
	});

	it("gives Categories without a choice their suggested Flex Bucket", () => {
		const created = budgets.freshStart(userId, sourceId, {
			name: "Household Forecast",
			month: "2026-05",
			mode: "forecast",
		});

		const month = new ForecastPlanningService(db).getMonth(
			created.id,
			"2026-05",
		);
		expect(
			month.rows
				.filter((row) => row.groupKind === "expense")
				.map(({ name, flexBucket }) => ({ name, flexBucket })),
		).toEqual([
			{ name: "Rent", flexBucket: "fixed" },
			{ name: "Car Payment", flexBucket: "fixed" },
			{ name: "Insurance", flexBucket: "non_monthly" },
			{ name: "Flex Budget", flexBucket: "flex" },
		]);
	});

	it("turns Rollover on for Non-Monthly Categories from the Fresh Start month", () => {
		const created = budgets.freshStart(userId, sourceId, {
			name: "Household Forecast",
			month: "2025-03",
			mode: "forecast",
			flexBuckets: { dining: "non_monthly", rent: "flex" },
		});

		const month = new ForecastPlanningService(db).getMonth(
			created.id,
			"2025-03",
		);
		expect(
			month.rows
				.filter((row) => row.groupKind === "expense")
				.map(({ name, rolloverActive }) => [name, rolloverActive]),
		).toEqual([
			["Car Payment", false],
			["Insurance", true],
			["Dining", true],
			["Flex Budget", false],
		]);
	});

	it("creates the Forecast budget with the chosen Flex Buckets and leaves the source unchanged", () => {
		const suggestionsBefore = readFlexBucketSuggestions(db, sourceId, "owner");

		const created = budgets.freshStart(userId, sourceId, {
			name: "Household Forecast",
			month: "2026-05",
			mode: "forecast",
			flexBuckets: { dining: "non_monthly" },
		});

		const month = new ForecastPlanningService(db).getMonth(
			created.id,
			"2026-05",
		);
		expect(
			month.rows
				.filter((row) => row.groupKind === "expense")
				.map(({ name, flexBucket }) => ({ name, flexBucket })),
		).toEqual([
			{ name: "Rent", flexBucket: "fixed" },
			{ name: "Car Payment", flexBucket: "fixed" },
			{ name: "Insurance", flexBucket: "non_monthly" },
			{ name: "Dining", flexBucket: "non_monthly" },
			{ name: "Flex Budget", flexBucket: "flex" },
		]);
		expect(readFlexBucketSuggestions(db, sourceId, "owner")).toEqual(
			suggestionsBefore,
		);
	});
});
