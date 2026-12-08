import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { Minor, Month } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { createTestDb } from "../test-utils";

describe("ForecastPlanningService (Category Layout month query)", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: ForecastPlanningService;
	let budgetId: string;
	let checkingId: string;
	let salaryId: string;
	let rentId: string;
	let coffeeId: string;
	let giftsId: string;
	let oldHobbyId: string;

	function spend(categoryId: string | null, date: string, amount: Minor): void {
		const now = new Date();
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId: checkingId,
				categoryId,
				date,
				amount,
				createdAt: now,
				updatedAt: now,
			})
			.run();
	}

	function setCategoryPlanned(
		categoryId: string,
		month: Month,
		amount: Minor,
	): void {
		service.setPlanned(
			budgetId,
			{ target: { kind: "category", categoryId }, month, amount },
			"owner",
		);
	}

	beforeEach(() => {
		db = createTestDb();
		service = new ForecastPlanningService(db);
		const now = new Date();
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		const incomeGroupId = generateId();
		const expenseGroupId = generateId();
		salaryId = generateId();
		rentId = generateId();
		coffeeId = generateId();
		giftsId = generateId();
		oldHobbyId = generateId();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "Planner",
				email: "planner@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Forecast Budget",
				currency: "USD",
				mode: "forecast",
				forecastLayout: "category",
				createdBy: userId,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: checkingId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: incomeGroupId,
					budgetId,
					name: "Income",
					kind: "income",
					sortOrder: 0,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: expenseGroupId,
					budgetId,
					name: "Living",
					kind: "expense",
					sortOrder: 1,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: salaryId, groupId: incomeGroupId, name: "Salary", sortOrder: 0 },
				{ id: rentId, groupId: expenseGroupId, name: "Rent", sortOrder: 0 },
				{ id: coffeeId, groupId: expenseGroupId, name: "Coffee", sortOrder: 1 },
				{
					id: giftsId,
					groupId: expenseGroupId,
					name: "Gifts",
					sortOrder: 2,
					isHidden: true,
				},
				{
					id: oldHobbyId,
					groupId: expenseGroupId,
					name: "Old Hobby",
					sortOrder: 3,
					isHidden: true,
				},
			])
			.run();
	});

	it("returns the worked example month summary in Category Layout", () => {
		setCategoryPlanned(salaryId, "2026-03", 300000);
		setCategoryPlanned(rentId, "2026-03", 150000);
		spend(salaryId, "2026-03-01", 300000);
		spend(rentId, "2026-03-02", -150000);
		spend(coffeeId, "2026-03-05", -4000);
		spend(giftsId, "2026-03-10", -2500);
		spend(null, "2026-03-12", 10000);
		spend(null, "2026-03-13", -6000);

		const result = service.getMonth(budgetId, "2026-03");

		expect(
			result.rows.map(({ name, planned, actual, remaining }) => ({
				name,
				planned,
				actual,
				remaining,
			})),
		).toEqual([
			{ name: "Salary", planned: 300000, actual: 300000, remaining: 0 },
			{ name: "Rent", planned: 150000, actual: 150000, remaining: 0 },
			{ name: "Coffee", planned: 0, actual: 4000, remaining: -4000 },
		]);
		expect(result.hiddenActiveCategories).toEqual([
			expect.objectContaining({
				target: { kind: "category", categoryId: giftsId },
				name: "Gifts",
				planned: 0,
				actual: 2500,
				remaining: -2500,
			}),
		]);
		expect(result.uncategorized).toEqual({ inflow: 10000, outflow: 6000 });
		expect(result.totals).toEqual({
			expectedIncome: 300000,
			plannedExpenses: 150000,
			plannedGoals: 0,
			leftToBudget: 150000,
			actualIncome: 310000,
			actualExpenses: 162500,
			actualCashFlow: 147500,
		});
	});

	it("lists a hidden Category with Planned but no Actual in hiddenActiveCategories and counts its Planned in Left to Budget", () => {
		setCategoryPlanned(salaryId, "2026-03", 300000);
		setCategoryPlanned(oldHobbyId, "2026-03", 7000);

		const result = service.getMonth(budgetId, "2026-03");

		expect(result.rows.map((row) => row.name)).toEqual([
			"Salary",
			"Rent",
			"Coffee",
		]);
		expect(result.hiddenActiveCategories).toEqual([
			expect.objectContaining({
				target: { kind: "category", categoryId: oldHobbyId },
				name: "Old Hobby",
				planned: 7000,
				actual: 0,
				remaining: 7000,
			}),
		]);
		expect(result.totals).toMatchObject({
			expectedIncome: 300000,
			plannedExpenses: 7000,
			leftToBudget: 293000,
		});
	});

	describe("Apply to future months", () => {
		const groceries = () => ({
			kind: "category" as const,
			categoryId: coffeeId,
		});
		const groceriesPlanned = (month: Month) =>
			service
				.getMonth(budgetId, month)
				.rows.find((row) => row.name === "Coffee")?.planned;

		function applyToFuture(month: Month, amount: Minor) {
			return service.setPlanned(
				budgetId,
				{ target: groceries(), month, amount, applyToFuture: true },
				"editor",
			);
		}

		it("previews the overwritten custom months, then applies $520 from May 2026 indefinitely", () => {
			applyToFuture("2026-01", 50000);
			setCategoryPlanned(coffeeId, "2026-03", 60000);
			setCategoryPlanned(coffeeId, "2026-07", 65000);
			setCategoryPlanned(coffeeId, "2026-12", 55000);
			setCategoryPlanned(coffeeId, "2027-02", 70000);
			const input = {
				target: groceries(),
				month: "2026-05",
				amount: 52000,
				applyToFuture: true,
			};

			const preview = service.previewPlanned(budgetId, input, "editor");

			const overwrittenMonths = {
				count: 3,
				months: [
					{ month: "2026-07", onward: false },
					{ month: "2026-12", onward: false },
					{ month: "2027-02", onward: false },
				],
			};
			expect(preview).toEqual({ overwrittenMonths });
			expect(service.setPlanned(budgetId, input, "editor")).toEqual({
				target: groceries(),
				month: "2026-05",
				planned: 52000,
				applyToFuture: true,
				overwrittenMonths,
			});
			expect(groceriesPlanned("2026-03")).toBe(60000);
			expect(groceriesPlanned("2026-04")).toBe(50000);
			for (const month of [
				"2026-05",
				"2026-07",
				"2026-12",
				"2027-02",
				"2035-01",
			]) {
				expect(groceriesPlanned(month)).toBe(52000);
			}

			setCategoryPlanned(coffeeId, "2026-06", 48000);

			expect(groceriesPlanned("2026-06")).toBe(48000);
			expect(groceriesPlanned("2026-07")).toBe(52000);
		});

		it("lists a later effective-from value once by its start month, then replaces it", () => {
			applyToFuture("2026-01", 50000);
			applyToFuture("2026-09", 60000);
			const input = {
				target: groceries(),
				month: "2026-05",
				amount: 52000,
				applyToFuture: true,
			};

			const preview = service.previewPlanned(budgetId, input, "owner");

			expect(preview).toEqual({
				overwrittenMonths: {
					count: 1,
					months: [{ month: "2026-09", onward: true }],
				},
			});
			expect(groceriesPlanned("2026-09")).toBe(60000);

			service.setPlanned(budgetId, input, "owner");

			expect(groceriesPlanned("2026-04")).toBe(50000);
			expect(groceriesPlanned("2026-09")).toBe(52000);
			expect(groceriesPlanned("2028-09")).toBe(52000);
		});
	});

	it("changes only the edited month when Rent is set to $1,600 for March", () => {
		for (const month of ["2026-02", "2026-03", "2026-04"]) {
			setCategoryPlanned(rentId, month, 150000);
		}

		const result = service.setPlanned(
			budgetId,
			{
				target: { kind: "category", categoryId: rentId },
				month: "2026-03",
				amount: 160000,
			},
			"editor",
		);

		expect(result).toEqual({
			target: { kind: "category", categoryId: rentId },
			month: "2026-03",
			planned: 160000,
			applyToFuture: false,
			overwrittenMonths: { count: 0, months: [] },
		});
		const rentPlanned = (month: Month) =>
			service.getMonth(budgetId, month).rows.find((row) => row.name === "Rent")
				?.planned;
		expect(rentPlanned("2026-02")).toBe(150000);
		expect(rentPlanned("2026-03")).toBe(160000);
		expect(rentPlanned("2026-04")).toBe(150000);
	});
});
