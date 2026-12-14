import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type {
	ForecastQuickFillSource,
	Minor,
	Month,
} from "@/lib/contracts/common";
import type {
	ForecastMonthSummary,
	ForecastPlanTarget,
	ForecastQuickFillInput,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const APRIL: Month = "2027-04";

function plannedByName(summary: ForecastMonthSummary) {
	return Object.fromEntries(summary.rows.map((row) => [row.name, row.planned]));
}

describe("Quick-Fill Planned amounts", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let planning: ForecastPlanningService;
	let settings: ForecastSettingsService;
	let budgetId: string;
	let checkingId: string;
	let groceriesId: string;
	let groceries: ForecastPlanTarget;

	function seedBudget(): void {
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		const livingId = generateId();
		groceriesId = generateId();
		groceries = { kind: "category", categoryId: groceriesId };
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Planner",
				email: `${userId}@example.com`,
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Forecast Budget",
				mode: "forecast",
				timezone: "UTC",
				forecastLayout: "category",
				flexLayoutInitialized: true,
				createdBy: userId,
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: checkingId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
			})
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: livingId, budgetId, name: "Living", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values({ id: groceriesId, groupId: livingId, name: "Groceries" })
			.run();
	}

	/** Adds a Category Group with Categories; returns their ids. */
	function addGroup(
		name: string,
		categoryNames: string[],
		kind: "expense" | "income" = "expense",
	) {
		const groupId = generateId();
		db.insert(schema.categoryGroup)
			.values({
				id: groupId,
				budgetId,
				name,
				kind,
				sortOrder: kind === "income" ? -1 : 1,
			})
			.run();
		const ids = categoryNames.map((categoryName, sortOrder) => {
			const id = generateId();
			db.insert(schema.category)
				.values({ id, groupId, name: categoryName, sortOrder })
				.run();
			return id;
		});
		return { groupId, ids };
	}

	function spend(categoryId: string, date: string, amount: Minor): void {
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId: checkingId,
				categoryId,
				date,
				amount,
			})
			.run();
	}

	function plan(
		target: ForecastPlanTarget,
		month: Month,
		amount: Minor,
		applyToFuture = false,
	): void {
		planning.setPlanned(
			budgetId,
			{ target, month, amount, applyToFuture },
			"editor",
		);
	}

	function schedule(
		values: Partial<typeof schema.scheduledTransaction.$inferInsert> & {
			nextDate: string;
			amount: Minor;
		},
		splits: { categoryId: string; amount: Minor }[] = [],
	): string {
		const id = generateId();
		db.insert(schema.scheduledTransaction)
			.values({ id, accountId: checkingId, frequency: "monthly", ...values })
			.run();
		for (const split of splits) {
			db.insert(schema.scheduledTransactionSplit)
				.values({ id: generateId(), scheduledTransactionId: id, ...split })
				.run();
		}
		return id;
	}

	function fill(
		source: ForecastQuickFillSource,
		options: Partial<ForecastQuickFillInput> = {},
	): ForecastQuickFillInput {
		return { month: APRIL, source, ...options };
	}

	/**
	 * Groceries: Planned $500 in Mar; Actual $510 Jan, $470 Feb, $430 Mar; two
	 * scheduled $50 outflows in April.
	 */
	function seedWorkedExample(): void {
		seedBudget();
		plan(groceries, "2027-03", 50000);
		spend(groceriesId, "2027-01-10", -51000);
		spend(groceriesId, "2027-02-10", -47000);
		spend(groceriesId, "2027-03-10", -43000);
		db.insert(schema.scheduledTransaction)
			.values({
				id: generateId(),
				accountId: checkingId,
				frequency: "twice_a_month",
				nextDate: "2027-04-01",
				amount: -5000,
				categoryId: groceriesId,
			})
			.run();
	}

	beforeEach(() => {
		db = createTestDb();
		planning = new ForecastPlanningService(db);
		settings = new ForecastSettingsService(db);
	});

	it.each([
		["last_month_planned", 50000],
		["last_month_actual", 43000],
		["three_month_average_actual", 47000],
		["scheduled_transactions", 10000],
	] as const)(
		"runs the worked example: %s fills Groceries with %i",
		(source, expected) => {
			seedWorkedExample();

			const preview = planning.previewQuickFill(
				budgetId,
				fill(source, { target: groceries }),
				"editor",
			);
			expect(preview.rows).toEqual([
				{
					target: groceries,
					name: "Groceries",
					currentPlanned: 0,
					planned: expected,
					overwrittenMonths: { count: 0, months: [] },
				},
			]);
			expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
				Groceries: 0,
			});

			planning.quickFill(
				budgetId,
				fill(source, { target: groceries }),
				"editor",
			);
			expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
				Groceries: expected,
			});
			expect(plannedByName(planning.getMonth(budgetId, "2027-05"))).toEqual({
				Groceries: 0,
			});
		},
	);

	it("leaves a skipped occurrence out of the scheduled_transactions fill but keeps the next month's", () => {
		seedBudget();
		const id = schedule({
			nextDate: "2027-03-15",
			amount: -5000,
			categoryId: groceriesId,
		});
		db.insert(schema.scheduledTransactionOccurrence)
			.values({
				scheduledTransactionId: id,
				occurrenceDate: "2027-04-15",
				status: "skipped",
			})
			.run();

		const filledIn = (month: Month) =>
			planning
				.previewQuickFill(
					budgetId,
					fill("scheduled_transactions", { month, target: groceries }),
					"editor",
				)
				.rows.map(({ planned }) => planned);
		expect(filledIn(APRIL)).toEqual([0]);
		expect(filledIn("2027-05")).toEqual([5000]);
	});

	it("leaves an occurrence entered ahead out of the scheduled_transactions fill and restores it once deleted", () => {
		seedBudget();
		const schedules = new ScheduledTransactionService(db);
		const transactions = new TransactionService(db);
		const id = schedule({
			nextDate: "2027-03-15",
			amount: -5000,
			categoryId: groceriesId,
		});
		const { transactionId } = schedules.postOccurrence(
			budgetId,
			id,
			"2027-04-15",
		);

		const inputFor = (month: Month) =>
			fill("scheduled_transactions", { month, target: groceries });
		const filledIn = (month: Month) =>
			planning
				.previewQuickFill(budgetId, inputFor(month), "editor")
				.rows.map(({ planned }) => planned);

		expect(filledIn("2027-03")).toEqual([5000]);
		expect(filledIn(APRIL)).toEqual([0]);
		expect(filledIn("2027-05")).toEqual([5000]);

		planning.quickFill(budgetId, inputFor(APRIL), "editor");
		expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
			Groceries: 0,
		});

		transactions.delete(budgetId, transactionId);

		expect(filledIn(APRIL)).toEqual([5000]);
		planning.quickFill(budgetId, inputFor(APRIL), "editor");
		expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
			Groceries: 5000,
		});
	});

	it("runs the By Group worked example: a bulk last month's Actual fill sets Kids to $160 and leaves its Categories' Planned unchanged", () => {
		seedBudget();
		const {
			groupId: kidsId,
			ids: [schoolId, toysId],
		} = addGroup("Kids", ["School", "Toys"]);
		const school = { kind: "category", categoryId: schoolId } as const;
		const toys = { kind: "category", categoryId: toysId } as const;
		const kids = { kind: "category_group", groupId: kidsId } as const;
		plan(school, "2027-01", 10000, true);
		plan(toys, "2027-01", 5000, true);
		settings.setBudgetingScope(
			budgetId,
			{ groupId: kidsId, scope: "by_group" },
			"editor",
		);
		spend(schoolId, "2027-03-05", -9000);
		spend(toysId, "2027-03-06", -7000);
		spend(groceriesId, "2027-03-07", -43000);

		const input = fill("last_month_actual");
		expect(planning.previewQuickFill(budgetId, input, "editor").rows).toEqual([
			{
				target: groceries,
				name: "Groceries",
				currentPlanned: 0,
				planned: 43000,
				overwrittenMonths: { count: 0, months: [] },
			},
			{
				target: kids,
				name: "Kids",
				currentPlanned: 0,
				planned: 16000,
				overwrittenMonths: { count: 0, months: [] },
			},
		]);

		expect(planning.quickFill(budgetId, input, "editor").rows).toMatchObject([
			{ target: groceries, planned: 43000 },
			{ target: kids, planned: 16000 },
		]);
		expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
			Groceries: 43000,
			Kids: 16000,
		});
		settings.setBudgetingScope(
			budgetId,
			{ groupId: kidsId, scope: "by_category" },
			"editor",
		);
		expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
			Groceries: 43000,
			School: 10000,
			Toys: 5000,
		});
	});

	it("fills the Flex Budget from the Flex-bucket Categories' scheduled lines in Flex Layout, applies to future months, and leaves their own Planned unchanged", () => {
		seedBudget();
		const {
			ids: [salaryId],
		} = addGroup("Income", ["Salary"], "income");
		const {
			ids: [rentId, diningId],
		} = addGroup("Home", ["Rent", "Dining"]);
		const salary = { kind: "category", categoryId: salaryId } as const;
		const rent = { kind: "category", categoryId: rentId } as const;
		const flexBudget = { kind: "flex_budget" } as const;
		settings.setFlexBucket(
			budgetId,
			{ target: rent, bucket: "fixed" },
			"editor",
		);
		db.update(schema.budget).set({ forecastLayout: "flex" }).run();
		plan(groceries, "2027-01", 50000, true);
		plan(flexBudget, "2027-01", 60000, true);
		plan(flexBudget, "2027-06", 65000);
		plan(flexBudget, "2027-09", 70000, true);

		schedule({
			frequency: "twice_a_month",
			nextDate: "2027-04-01",
			amount: 300000,
			categoryId: salaryId,
		});
		schedule({ nextDate: "2027-04-01", amount: -120000, categoryId: rentId });
		schedule({ nextDate: "2027-04-10", amount: -2000, categoryId: diningId });
		schedule({ frequency: "once", nextDate: "2027-04-20", amount: -8000 }, [
			{ categoryId: groceriesId, amount: -5000 },
			{ categoryId: rentId, amount: -3000 },
		]);
		schedule({ nextDate: "2027-05-01", amount: -9900, categoryId: diningId });

		const input = fill("scheduled_transactions", { applyToFuture: true });
		const expected = [
			{
				target: salary,
				name: "Salary",
				currentPlanned: 0,
				planned: 600000,
				overwrittenMonths: { count: 0, months: [] },
			},
			{
				target: rent,
				name: "Rent",
				currentPlanned: 0,
				planned: 123000,
				overwrittenMonths: { count: 0, months: [] },
			},
			{
				target: flexBudget,
				name: "Flex Budget",
				currentPlanned: 60000,
				planned: 7000,
				overwrittenMonths: {
					count: 2,
					months: [
						{ month: "2027-06", onward: false },
						{ month: "2027-09", onward: true },
					],
				},
			},
		];
		expect(planning.previewQuickFill(budgetId, input, "editor")).toEqual({
			month: APRIL,
			source: "scheduled_transactions",
			applyToFuture: true,
			rows: expected,
		});
		expect(plannedByName(planning.getMonth(budgetId, "2027-09"))).toMatchObject(
			{ "Flex Budget": 70000 },
		);

		expect(planning.quickFill(budgetId, input, "editor").rows).toEqual(
			expected,
		);
		for (const month of [APRIL, "2027-06", "2027-12"] as const) {
			expect(plannedByName(planning.getMonth(budgetId, month))).toEqual({
				Salary: 600000,
				Rent: 123000,
				"Flex Budget": 7000,
			});
		}
		expect(plannedByName(planning.getMonth(budgetId, "2027-03"))).toEqual({
			Salary: 0,
			Rent: 0,
			"Flex Budget": 60000,
		});
		db.update(schema.budget).set({ forecastLayout: "category" }).run();
		expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
			Salary: 600000,
			Groceries: 50000,
			Rent: 123000,
			Dining: 0,
		});
	});

	it("fills 0 when an expense row's last month Actual is a net refund", () => {
		seedBudget();
		plan(groceries, APRIL, 20000);
		spend(groceriesId, "2027-03-02", 1500);

		const input = fill("last_month_actual", { target: groceries });
		expect(planning.previewQuickFill(budgetId, input, "editor").rows).toEqual([
			expect.objectContaining({ currentPlanned: 20000, planned: 0 }),
		]);
		planning.quickFill(budgetId, input, "editor");
		expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
			Groceries: 0,
		});
	});

	it("rejects a single-row fill for a target that is not a planned row of the active layout and saves nothing", () => {
		seedBudget();
		const {
			groupId: kidsId,
			ids: [schoolId],
		} = addGroup("Kids", ["School"]);
		plan({ kind: "category", categoryId: schoolId }, APRIL, 10000);
		settings.setBudgetingScope(
			budgetId,
			{ groupId: kidsId, scope: "by_group" },
			"editor",
		);
		spend(schoolId, "2027-03-05", -9000);

		for (const [target, status] of [
			[{ kind: "category", categoryId: schoolId }, 422],
			[{ kind: "flex_budget" }, 422],
			[{ kind: "category", categoryId: "missing" }, 404],
			[{ kind: "category_group", groupId: "missing" }, 404],
		] as const) {
			const input = fill("last_month_actual", { target });
			expect(() =>
				planning.previewQuickFill(budgetId, input, "editor"),
			).toThrow(expect.objectContaining({ status }));
			expect(() => planning.quickFill(budgetId, input, "editor")).toThrow(
				expect.objectContaining({ status }),
			);
		}
		settings.setBudgetingScope(
			budgetId,
			{ groupId: kidsId, scope: "by_category" },
			"editor",
		);
		expect(plannedByName(planning.getMonth(budgetId, APRIL))).toEqual({
			Groceries: 0,
			School: 10000,
		});
	});
});
