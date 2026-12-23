import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type { ReportFiltersInput } from "@/lib/contracts/report-filters";
import { reportFiltersInput } from "@/lib/contracts/report-filters";
import type { SaveReportInput } from "@/lib/contracts/saved-reports";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { GoalService } from "@/lib/services/goal-service";
import { MemberService } from "@/lib/services/member-service";
import { PayeeService } from "@/lib/services/payee-service";
import { SavedReportService } from "@/lib/services/saved-report-service";
import { TagService } from "@/lib/services/tag-service";
import { createTestDb } from "../test-utils";

describe("Fresh Start Saved Reports", () => {
	let db: ReturnType<typeof createTestDb>;
	let budgets: BudgetService;
	let reports: SavedReportService;
	let sourceId: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values(
				["ana", "bo"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		budgets = new BudgetService(db);
		reports = new SavedReportService(db);
	});

	function createSource(mode: BudgetMode) {
		sourceId = budgets.create("ana", { name: "Household", mode }).id;
		new MemberService(db).addByEmail(sourceId, {
			email: "bo@example.com",
			role: "editor",
		});
	}

	function addAccount(name: string, { closed = false } = {}): string {
		const { id } = new AccountService(db).create(sourceId, {
			name,
			type: "checking",
		});
		if (closed) {
			db.update(schema.financialAccount)
				.set({ closed: true })
				.where(eq(schema.financialAccount.id, id))
				.run();
		}
		return id;
	}

	function addCategory(
		name: string,
		kind: "income" | "expense" = "expense",
	): { groupId: string; categoryId: string } {
		const categories = new CategoryService(db);
		const group = categories.createGroup(sourceId, {
			name: `${name} group`,
			kind,
		});
		return {
			groupId: group.id,
			categoryId: categories.createCategory(sourceId, group.id, { name }).id,
		};
	}

	function save(
		name: string,
		setup: Partial<Omit<SaveReportInput, "name" | "filters">> & {
			filters?: ReportFiltersInput;
		} = {},
		userId = "ana",
	): string {
		const { filters = {}, ...rest } = setup;
		return reports.create(
			sourceId,
			{
				reportType: "spending_breakdown",
				groupingMode: null,
				period: { kind: "relative", preset: "this_month" },
				...rest,
				name,
				filters: reportFiltersInput.parse(filters),
			},
			{ userId, role: "owner" },
		).id;
	}

	function freshStart(mode: BudgetMode, resetMemberAttribution?: boolean) {
		return budgets.freshStart("ana", sourceId, {
			name: "Fresh",
			month: "2026-06",
			mode,
			resetMemberAttribution,
		});
	}

	/** The rows as stored, since loading a report hides references it can't find. */
	function storedReports(budgetId: string) {
		return db
			.select()
			.from(schema.savedReport)
			.where(eq(schema.savedReport.budgetId, budgetId))
			.orderBy(schema.savedReport.sortOrder)
			.all();
	}

	/** The ID of the one record called `name` in the Budget's copy. */
	const copyOf = {
		account: (budgetId: string, name: string) =>
			new AccountService(db).list(budgetId).find((row) => row.name === name)
				?.id as string,
		group: (budgetId: string, name: string) =>
			new CategoryService(db)
				.listGroupsWithCategories(budgetId)
				.find((row) => row.name === name)?.id as string,
		goal: (budgetId: string, name: string) =>
			new GoalService(db).list(budgetId).goals.find((row) => row.name === name)
				?.id as string,
		category: (budgetId: string, name: string) =>
			new CategoryService(db)
				.listGroupsWithCategories(budgetId)
				.flatMap((group) => group.categories)
				.find((row) => row.name === name)?.id as string,
		payee: (budgetId: string, name: string) =>
			new PayeeService(db).list(budgetId).find((row) => row.name === name)
				?.id as string,
		tag: (budgetId: string, name: string) =>
			new TagService(db).list(budgetId).find((row) => row.name === name)
				?.id as string,
	};

	it("converts the worked example's two reports into Zero-Based Mode", () => {
		createSource("forecast");
		const checking = addAccount("Checking");
		const oldSavings = addAccount("Old Savings", { closed: true });
		const groceries = addCategory("Groceries");
		const salary = addCategory("Salary", "income");
		save("Household", {
			reportType: "income_expense",
			groupingMode: "category",
			period: { kind: "relative", preset: "last_3_months" },
			filters: {
				include: {
					accountIds: [checking, oldSavings],
					categoryIds: [groceries.categoryId, salary.categoryId],
					flexBuckets: ["flex"],
				},
			},
		});
		save("Old account", { filters: { include: { accountIds: [oldSavings] } } });
		const originals = storedReports(sourceId);

		const fresh = freshStart("zero_based");

		const copies = reports.list(fresh.id);
		expect(copies.map((report) => report.name)).toEqual([
			"Household",
			"Old account",
		]);
		expect(copies[0]).toMatchObject({
			reportType: "income_expense",
			groupingMode: "payee",
			period: { kind: "relative", preset: "last_3_months" },
		});
		const [household, oldAccount] = storedReports(fresh.id);
		expect(household.filters).toEqual(
			reportFiltersInput.parse({
				include: {
					accountIds: [copyOf.account(fresh.id, "Checking")],
					categoryIds: [copyOf.category(fresh.id, "Groceries")],
				},
			}),
		);
		expect(oldAccount.filters).toEqual(reportFiltersInput.parse({}));
		expect(storedReports(sourceId)).toEqual(originals);
	});

	it.each(["forecast", "zero_based"] as const)(
		"carries the worked example's Goal filters only into Forecast Mode (to %s)",
		(targetMode) => {
			createSource("forecast");
			const checking = addAccount("Checking");
			const goals = new GoalService(db);
			const [emergencyFund, oldVacation] = [
				"Emergency Fund",
				"Old Vacation",
			].map(
				(name) =>
					goals.create(sourceId, { name, targetAmount: 500_000 }, "owner").id,
			);
			goals.update(sourceId, oldVacation, { isArchived: true }, "owner");
			save("Both", {
				filters: {
					include: {
						goalIds: [emergencyFund, oldVacation],
						accountIds: [checking],
					},
					includeSpendFromGoal: true,
				},
			});
			save("Old Vacation only", {
				filters: { include: { goalIds: [oldVacation] } },
			});
			save("Excluded", {
				filters: { exclude: { goalIds: [emergencyFund, oldVacation] } },
			});
			const originals = storedReports(sourceId);

			const fresh = freshStart(targetMode);

			const newEmergencyFund =
				targetMode === "forecast"
					? [copyOf.goal(fresh.id, "Emergency Fund")]
					: [];
			const setting = targetMode === "forecast" && {
				includeSpendFromGoal: true,
			};
			const copies = storedReports(fresh.id);
			expect(copies.map((row) => row.name)).toEqual([
				"Both",
				"Old Vacation only",
				"Excluded",
			]);
			expect(copies.map((row) => row.filters)).toEqual([
				reportFiltersInput.parse({
					include: {
						goalIds: newEmergencyFund,
						accountIds: [copyOf.account(fresh.id, "Checking")],
					},
					...setting,
				}),
				reportFiltersInput.parse({}),
				reportFiltersInput.parse({ exclude: { goalIds: newEmergencyFund } }),
			]);
			expect(storedReports(sourceId)).toEqual(originals);
		},
	);

	it.each([
		["zero_based", "zero_based"],
		["zero_based", "forecast"],
		["forecast", "forecast"],
		["forecast", "zero_based"],
	] as const)(
		"points every filter of a %s report at its %s copies",
		(sourceMode, targetMode) => {
			createSource(sourceMode);
			const checking = addAccount("Checking");
			const groceries = addCategory("Groceries");
			const payee = new PayeeService(db).create(
				sourceId,
				{ name: "Market" },
				"owner",
			).id;
			const tag = new TagService(db).create(sourceId, {
				name: "Trip",
				color: "teal",
			}).id;
			save(
				"Everything",
				{
					period: {
						kind: "fixed",
						startDate: "2026-01-01",
						endDate: "2026-03-31",
					},
					filters: {
						include: {
							accountFamilies: ["cash"],
							accountIds: [checking],
							categoryGroupIds: [groceries.groupId],
							categoryIds: [groceries.categoryId, null],
							payeeIds: [payee, null],
							tagIds: [tag],
							attributedUserIds: ["bo", null],
						},
						exclude: {
							accountIds: [checking],
							categoryIds: [groceries.categoryId],
							payeeIds: [payee],
							tagIds: [tag],
						},
						tagMatch: "all",
					},
				},
				"bo",
			);
			const originals = storedReports(sourceId);

			const fresh = freshStart(targetMode);

			const newChecking = copyOf.account(fresh.id, "Checking");
			const newGroceries = copyOf.category(fresh.id, "Groceries");
			const newPayee = copyOf.payee(fresh.id, "Market");
			const newTag = copyOf.tag(fresh.id, "Trip");
			const [copy] = storedReports(fresh.id);
			expect(copy.filters).toEqual(
				reportFiltersInput.parse({
					include: {
						accountFamilies: ["cash"],
						accountIds: [newChecking],
						categoryGroupIds: [copyOf.group(fresh.id, "Groceries group")],
						categoryIds: [newGroceries, null],
						payeeIds: [newPayee, null],
						tagIds: [newTag],
						attributedUserIds: ["bo", null],
					},
					exclude: {
						accountIds: [newChecking],
						categoryIds: [newGroceries],
						payeeIds: [newPayee],
						tagIds: [newTag],
					},
					tagMatch: "all",
				}),
			);
			expect(copy).toMatchObject({
				name: "Everything",
				dateRangeKind: "fixed",
				startDate: "2026-01-01",
				endDate: "2026-03-31",
				createdByUserId: "bo",
			});
			expect(reports.list(fresh.id)[0].removedFilters).toEqual([]);
			expect(storedReports(sourceId)).toEqual(originals);
		},
	);

	it("keeps Flex Bucket filters and the grouping between Forecast Budgets", () => {
		createSource("forecast");
		save("Fixed costs", {
			reportType: "income_expense",
			groupingMode: "category",
			filters: { exclude: { flexBuckets: ["fixed"] } },
		});

		const [copy] = storedReports(freshStart("forecast").id);

		expect(copy.groupingMode).toBe("category");
		expect(copy.filters.exclude.flexBuckets).toEqual(["fixed"]);
	});

	it.each([
		{
			targetMode: "zero_based",
			groupings: ["category_group", "group_to_category"],
			settings: {},
		},
		{
			targetMode: "forecast",
			groupings: ["flex_bucket", "group_to_category"],
			settings: { includeSpendFromGoal: true },
		},
	] as const)(
		"carries Cash Flow's Flex Bucket grouping and Spend from Goal only into Forecast Mode (to $targetMode)",
		({ targetMode, groupings, settings }) => {
			createSource("forecast");
			const period = {
				kind: "fixed",
				startDate: "2026-03-01",
				endDate: "2026-03-31",
			} as const;
			for (const groupingMode of [
				"flex_bucket",
				"group_to_category",
			] as const) {
				save(groupingMode, {
					reportType: "cash_flow",
					groupingMode,
					period,
					filters: {
						include: { payeeIds: [null] },
						includeSpendFromGoal: true,
					},
				});
			}

			const fresh = freshStart(targetMode);

			expect(reports.list(fresh.id)).toMatchObject(
				groupings.map((groupingMode) => ({
					reportType: "cash_flow",
					groupingMode,
					period,
				})),
			);
			for (const { filters } of storedReports(fresh.id)) {
				expect(filters).toEqual(
					reportFiltersInput.parse({
						include: { payeeIds: [null] },
						...settings,
					}),
				);
			}
		},
	);

	it("drops filters for specific members when Member Attribution is reset", () => {
		createSource("zero_based");
		save("Bo and shared", {
			filters: {
				include: { attributedUserIds: ["bo", null] },
				exclude: { attributedUserIds: ["ana"] },
			},
		});

		const [copy] = storedReports(freshStart("zero_based", true).id);

		expect(copy.filters).toEqual(
			reportFiltersInput.parse({
				include: { attributedUserIds: [null] },
			}),
		);
	});

	it("drops references to records deleted before the Fresh Start", () => {
		createSource("zero_based");
		const tags = new TagService(db);
		const tag = tags.create(sourceId, { name: "Trip", color: "teal" }).id;
		save("Tagged", { filters: { include: { tagIds: [tag] } } });
		db.delete(schema.tag).where(eq(schema.tag.id, tag)).run();

		const [copy] = storedReports(freshStart("zero_based").id);

		expect(copy.filters).toEqual(reportFiltersInput.parse({}));
	});

	it("starts a Budget without Saved Reports with none", () => {
		createSource("zero_based");

		expect(reports.list(freshStart("zero_based").id)).toEqual([]);
	});

	it("copies nothing when the Fresh Start fails", () => {
		createSource("zero_based");
		save("Spending");
		const originals = db.select().from(schema.savedReport).all();
		let copiedBeforeFailure = 0;

		expect(() =>
			budgets.freshStart(
				"ana",
				sourceId,
				{ name: "Fresh", month: "2026-06" },
				{
					afterClone: ({ tx, targetBudgetId }) => {
						copiedBeforeFailure = tx
							.select()
							.from(schema.savedReport)
							.where(eq(schema.savedReport.budgetId, targetBudgetId))
							.all().length;
						throw new Error("boom");
					},
				},
			),
		).toThrow("boom");

		expect(copiedBeforeFailure).toBe(1);
		expect(db.select().from(schema.savedReport).all()).toEqual(originals);
	});
});
