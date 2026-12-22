import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	type ForecastLayout,
	type Minor,
	type Month,
	monthRange,
} from "@/lib/contracts/common";
import {
	BUDGETING_SCOPE_NOT_CONFIGURED,
	FLEX_BUCKET_NOT_CONFIGURED,
	type ForecastMonthRow,
	type ForecastPlanTarget,
	ROLLOVER_NOT_CONFIGURED,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { ExportService } from "@/lib/services/export-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastRolloverAdjustmentService } from "@/lib/services/forecast-rollover-adjustments";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { createTestDb, rowCounts } from "../test-utils";
import { backupAtVersion } from "./backup-format-contract";

type Db = ReturnType<typeof createTestDb>;

const SOURCE = "openbudget_json" as const;
// Mid-2026 in UTC, so Rollover settings land on the months the test names.
const NOW = new Date("2026-06-15T12:00:00Z");
/** Every month the fixture touches, with a margin on both sides. */
const MONTHS = monthRange("2025-12", "2027-01");
const FLEX_BUDGET: ForecastPlanTarget = { kind: "flex_budget" };

function insertUser(db: Db, name: string): string {
	const id = generateId();
	db.insert(schema.user)
		.values({
			id,
			name,
			email: `${id}@example.com`,
			emailVerified: false,
		})
		.run();
	return id;
}

/**
 * A Flex Layout Forecast budget with Planned on Categories, a `By Group`
 * group and the Flex Budget, signed Rollover, and Moves and Resets made in
 * both layouts. Everything is written through the planning services.
 */
function seedForecastBudget(db: Db, ownerId: string) {
	const planning = new ForecastPlanningService(db);
	const rollover = new ForecastRolloverService(db);
	const adjustments = new ForecastRolloverAdjustmentService(db);
	const settings = new ForecastSettingsService(db);

	const budgetId = generateId();
	db.insert(schema.budget)
		.values({
			id: budgetId,
			name: "Forecast",
			mode: "forecast",
			timezone: "UTC",
			forecastLayout: "flex",
			flexLayoutInitialized: true,
			createdBy: ownerId,
		})
		.run();
	db.insert(schema.budgetMember)
		.values({ id: generateId(), budgetId, userId: ownerId, role: "owner" })
		.run();
	const checking = generateId();
	db.insert(schema.financialAccount)
		.values({ id: checking, budgetId, name: "Checking", type: "checking" })
		.run();
	const [incomeGroup, living, householdId] = [
		generateId(),
		generateId(),
		generateId(),
	];
	db.insert(schema.categoryGroup)
		.values([
			{ id: incomeGroup, budgetId, name: "Income", kind: "income" },
			{ id: living, budgetId, name: "Living", sortOrder: 1 },
			{
				id: householdId,
				budgetId,
				name: "Household",
				sortOrder: 2,
				budgetingScope: "by_group",
				flexBucket: "fixed",
			},
		])
		.run();
	const [salary, rent, dining, groceries, utilities, supplies] = [
		generateId(),
		generateId(),
		generateId(),
		generateId(),
		generateId(),
		generateId(),
	];
	db.insert(schema.category)
		.values([
			{ id: salary, groupId: incomeGroup, name: "Salary" },
			{ id: rent, groupId: living, name: "Rent", flexBucket: "fixed" },
			{
				id: dining,
				groupId: living,
				name: "Dining",
				flexBucket: "non_monthly",
				sortOrder: 1,
			},
			{ id: groceries, groupId: living, name: "Groceries", sortOrder: 2 },
			{ id: utilities, groupId: householdId, name: "Utilities" },
			{ id: supplies, groupId: householdId, name: "Supplies", sortOrder: 1 },
		])
		.run();
	const spend = (categoryId: string, date: string, amount: Minor) =>
		db
			.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId: checking,
				categoryId,
				date,
				amount,
			})
			.run();
	spend(salary, "2026-01-01", 500_000);
	spend(salary, "2026-02-01", 500_000);
	spend(utilities, "2026-01-10", -10_000);
	spend(supplies, "2026-03-12", -25_000);
	spend(dining, "2026-02-14", -8_000);
	spend(dining, "2026-04-02", -12_000);
	spend(groceries, "2026-01-20", -30_000);
	spend(groceries, "2026-03-20", -50_000);
	spend(rent, "2026-01-01", -150_000);

	const household: ForecastPlanTarget = {
		kind: "category_group",
		groupId: householdId,
	};
	const cat = (categoryId: string): ForecastPlanTarget => ({
		kind: "category",
		categoryId,
	});
	const plan = (
		target: ForecastPlanTarget,
		month: Month,
		amount: Minor,
		applyToFuture = true,
	) =>
		planning.setPlanned(
			budgetId,
			{ target, month, amount, applyToFuture },
			"owner",
		);
	const enable = (
		target: ForecastPlanTarget,
		startMonth: Month,
		startBalance = 0,
	) =>
		rollover.setRollover(
			budgetId,
			{ target, enabled: true, startMonth, startBalance },
			"owner",
			NOW,
		);
	const layout = (to: ForecastLayout) =>
		settings.setLayout(budgetId, { layout: to }, "owner", NOW);

	// Flex Layout: income, Fixed and Non-Monthly rows, the Flex Budget.
	plan(cat(salary), "2026-01", 500_000);
	plan(cat(rent), "2026-01", 150_000);
	plan(cat(dining), "2026-01", 20_000);
	plan(cat(dining), "2026-04", 5_000, false);
	plan(household, "2026-01", 30_000);
	plan(household, "2026-06", 35_000);
	// Suspended under `By Group`, but shown in Household's children.
	plan(cat(utilities), "2026-01", 12_000);
	plan(FLEX_BUDGET, "2026-01", 40_000);
	enable(household, "2026-01", -2_000);
	enable(cat(dining), "2026-01");
	enable(FLEX_BUDGET, "2026-02", 1_500);
	adjustments.moveRollover(
		budgetId,
		{ from: cat(dining), to: household, month: "2026-03", amount: 3_000 },
		"owner",
	);
	adjustments.moveRollover(
		budgetId,
		{ from: FLEX_BUDGET, to: cat(dining), month: "2026-05", amount: -1_000 },
		"owner",
	);
	adjustments.resetRollover(
		budgetId,
		{ target: FLEX_BUDGET, month: "2026-07", balance: 0 },
		"owner",
	);

	// Category Layout: Groceries is a row with its own Planned and Rollover.
	layout("category");
	plan(cat(groceries), "2026-01", 35_000);
	enable(cat(groceries), "2026-01");
	adjustments.moveRollover(
		budgetId,
		{ from: cat(groceries), to: household, month: "2026-04", amount: 2_500 },
		"owner",
	);
	adjustments.resetRollover(
		budgetId,
		{ target: household, month: "2026-08", balance: 10_000 },
		"owner",
	);
	adjustments.resetRollover(
		budgetId,
		{ target: cat(groceries), month: "2026-05", balance: -4_000 },
		"owner",
	);
	layout("flex");

	return { budgetId };
}

/** A month row with its ids replaced by names, so two Budgets compare. */
function rowValues(row: ForecastMonthRow) {
	return {
		kind: row.target.kind,
		name: row.name,
		group: row.groupName,
		flexBucket: row.flexBucket,
		planned: row.planned,
		actual: row.actual,
		rolloverActive: row.rolloverActive,
		rolloverCarry: row.rolloverCarry,
		remaining: row.remaining,
		children: row.children?.map(({ categoryId: _id, ...child }) => child),
	};
}

/** Every month of the Forecast grid in the Budget's current layout. */
function forecastGrid(db: Db, budgetId: string) {
	const planning = new ForecastPlanningService(db);
	return MONTHS.map((month) => {
		const summary = planning.getMonth(budgetId, month);
		return {
			month,
			layout: summary.layout,
			rows: summary.rows.map(rowValues),
			hidden: summary.hiddenActiveCategories.map(rowValues),
			totals: summary.totals,
		};
	});
}

function switchLayout(db: Db, budgetId: string, layout: ForecastLayout) {
	new ForecastSettingsService(db).setLayout(budgetId, { layout }, "owner", NOW);
}

function remainingOf(
	grid: ReturnType<typeof forecastGrid>,
	month: Month,
	name: string,
): Minor | undefined {
	return grid
		.find((m) => m.month === month)
		?.rows.find((row) => row.name === name)?.remaining;
}

describe("Migration Import: Forecast planning state", () => {
	let db: Db;
	let ownerId: string;
	let restorerId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb();
		ownerId = insertUser(db, "Source Owner");
		restorerId = insertUser(db, "Restorer");
		service = new MigrationImportService(db);
	});

	function backupOf(budgetId: string): string {
		return JSON.stringify(
			new ExportService(db).exportBackup(budgetId, ownerId),
		);
	}

	it("restores the same Remaining for every row and month, in both layouts", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const contents = backupOf(budgetId);

		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual([]);
		expect(preview.canCommit).toBe(true);
		const restored = await service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Forecast",
		});

		const sourceFlex = forecastGrid(db, budgetId);
		const restoredFlex = forecastGrid(db, restored.id);
		expect(restoredFlex.every((m) => m.layout === "flex")).toBe(true);
		expect(restoredFlex).toEqual(sourceFlex);
		// The `By Group` row's Categories are compared too.
		expect(
			restoredFlex
				.find((m) => m.month === "2026-01")
				?.rows.find((row) => row.name === "Household")?.children,
		).toEqual([
			expect.objectContaining({ name: "Utilities", planned: 12_000 }),
			expect.objectContaining({ name: "Supplies", planned: 0 }),
		]);
		// Worked example: Household starts at −20.00, plans 300.00 a month,
		// spends 100.00 in January and 250.00 in March, and gets the 30.00
		// Move from Dining in March and the 25.00 Move from Groceries in April
		// (Category Layout only, so Flex Layout leaves it out).
		expect(remainingOf(restoredFlex, "2026-04", "Household")).toBe(
			-2_000 + 4 * 30_000 - 10_000 - 25_000 + 3_000,
		);

		switchLayout(db, budgetId, "category");
		switchLayout(db, restored.id, "category");
		const restoredCategory = forecastGrid(db, restored.id);
		expect(restoredCategory.every((m) => m.layout === "category")).toBe(true);
		expect(restoredCategory).toEqual(forecastGrid(db, budgetId));
		expect(remainingOf(restoredCategory, "2026-04", "Household")).toBe(
			-2_000 + 4 * 30_000 - 10_000 - 25_000 + 3_000 + 2_500,
		);

		switchLayout(db, budgetId, "flex");
		switchLayout(db, restored.id, "flex");
		expect(forecastGrid(db, restored.id)).toEqual(restoredFlex);
		expect(forecastGrid(db, budgetId)).toEqual(sourceFlex);
	});

	it("blocks a damaged backup whose Planned, Move or Reset points at a missing target", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const backup = JSON.parse(backupOf(budgetId));
		const [entry] = backup.forecastPlanEntries.filter(
			(e: { targetKind: string }) => e.targetKind === "category",
		);
		entry.categoryId = "gone";
		const [move] = backup.forecastRolloverMoves.filter(
			(m: { toTargetKind: string }) => m.toTargetKind === "category_group",
		);
		move.toCategoryGroupId = "lost";
		const [reset] = backup.forecastRolloverResets;
		reset.month = "2026-13";

		const preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(backup),
		});

		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			`Planned for ${entry.month} refers to a missing Category (gone).`,
			`A Move Rollover in ${move.month} refers to a missing Category Group (lost).`,
			"A Reset Rollover has an invalid month 2026-13.",
		]);
	});

	it("blocks a damaged backup with a self-Move, Planned stored twice or two Reset Rollovers", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const backup = JSON.parse(backupOf(budgetId));
		const [move] = backup.forecastRolloverMoves;
		move.toTargetKind = move.fromTargetKind;
		move.toCategoryId = move.fromCategoryId;
		move.toCategoryGroupId = move.fromCategoryGroupId;
		const [entry] = backup.forecastPlanEntries;
		backup.forecastPlanEntries.push({ ...entry, amount: entry.amount + 1 });
		const [reset] = backup.forecastRolloverResets;
		backup.forecastRolloverResets.push({ ...reset, balance: 0 });

		const preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(backup),
		});

		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			`A Category, Category Group or the Flex Budget has Planned stored twice for ${entry.month}.`,
			`A Move Rollover in ${move.month} moves Rollover from a target to itself.`,
			`A Category, Category Group or the Flex Budget has two Reset Rollovers in ${reset.month}.`,
		]);
	});

	it("blocks a damaged backup whose Planned, Move or Reset breaks a planning service rule", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const backup = JSON.parse(backupOf(budgetId));
		const income = backup.groups.find(
			(g: { kind: string }) => g.kind === "income",
		);
		const [negative] = backup.forecastPlanEntries;
		negative.amount = -1;
		const groupEntry = backup.forecastPlanEntries.find(
			(e: { targetKind: string }) => e.targetKind === "category_group",
		);
		groupEntry.categoryGroupId = income.id;
		const [zeroMove] = backup.forecastRolloverMoves;
		zeroMove.amount = 0;
		const groupReset = backup.forecastRolloverResets.find(
			(r: { targetKind: string }) => r.targetKind === "category_group",
		);
		groupReset.categoryGroupId = income.id;

		const preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(backup),
		});

		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			`Planned for ${negative.month} is negative (-1).`,
			`Planned for ${groupEntry.month} refers to Category Group "Income", which isn't an expense group.`,
			`A Move Rollover in ${zeroMove.month} moves an amount of 0.`,
			`A Reset Rollover in ${groupReset.month} refers to Category Group "Income", which isn't an expense group.`,
		]);
	});

	describe("blocks a Move or Reset Rollover on a Category that isn't an expense Category", () => {
		/** The seeded backup and its income Category, "Salary". */
		function seededBackup() {
			const { budgetId } = seedForecastBudget(db, ownerId);
			const backup = JSON.parse(backupOf(budgetId));
			const salary = backup.categories.find(
				(c: { name: string }) => c.name === "Salary",
			);
			return { backup, salary };
		}

		it("a Move whose from Category is an income Category", async () => {
			const { backup, salary } = seededBackup();
			const move = backup.forecastRolloverMoves.find(
				(m: { fromTargetKind: string }) => m.fromTargetKind === "category",
			);
			move.fromCategoryId = salary.id;

			await blocked(JSON.stringify(backup), [
				`A Move Rollover in ${move.month} refers to Category "Salary", which isn't an expense Category.`,
			]);
		});

		it("a Move whose to Category is an income Category", async () => {
			const { backup, salary } = seededBackup();
			const move = backup.forecastRolloverMoves.find(
				(m: { toTargetKind: string }) => m.toTargetKind === "category",
			);
			move.toCategoryId = salary.id;

			await blocked(JSON.stringify(backup), [
				`A Move Rollover in ${move.month} refers to Category "Salary", which isn't an expense Category.`,
			]);
		});

		it("a Reset on an income Category", async () => {
			const { backup, salary } = seededBackup();
			const reset = backup.forecastRolloverResets.find(
				(r: { targetKind: string }) => r.targetKind === "category",
			);
			reset.categoryId = salary.id;

			await blocked(JSON.stringify(backup), [
				`A Reset Rollover in ${reset.month} refers to Category "Salary", which isn't an expense Category.`,
			]);
		});

		it("but Planned still restores on an income Category", async () => {
			const { backup, salary } = seededBackup();
			expect(
				backup.forecastPlanEntries.some(
					(e: { categoryId: string }) => e.categoryId === salary.id,
				),
			).toBe(true);

			expect(
				await service.preview({
					source: SOURCE,
					contents: JSON.stringify(backup),
				}),
			).toMatchObject({ canCommit: true, errors: [] });
		});
	});

	it("blocks a damaged backup whose Planned is on a Credit Card Payment Category", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const backup = JSON.parse(backupOf(budgetId));
		const [income] = backup.groups.filter(
			(g: { kind: string }) => g.kind === "income",
		);
		backup.groups.push({
			...income,
			id: "cc-group",
			name: "Credit Cards",
			kind: "cc_payment",
		});
		const [template] = backup.categories;
		backup.categories.push({
			...template,
			id: "cc-category",
			groupId: "cc-group",
			name: "Visa",
		});
		const entry = backup.forecastPlanEntries.find(
			(e: { targetKind: string }) => e.targetKind === "category",
		);
		entry.categoryId = "cc-category";

		// A Forecast Budget can't hold a Credit Card Payment Category Group at all, so
		// the group is refused too; the Planned row is reported on its own.
		await blocked(JSON.stringify(backup), [
			'Category Group "Credit Cards": Credit Card Payment category groups are not allowed in Forecast Mode',
			`Planned for ${entry.month} refers to Category "Visa", which is a Credit Card Payment Category.`,
		]);
	});

	/** The preview and the commit both refuse `contents`; nothing is written. */
	async function blocked(contents: string, errors: string[]) {
		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual(errors);
		const before = rowCounts(db);
		await expect(
			service.commit(restorerId, { source: SOURCE, contents, name: "Blocked" }),
		).rejects.toMatchObject({ status: 422, message: errors[0] });
		expect(rowCounts(db)).toEqual(before);
	}

	describe("blocks a backup whose mode-specific rows don't match its Budget Mode", () => {
		/**
		 * The seeded backup flipped to Zero-Based, with only `section`'s
		 * planning rows kept. Its Income group becomes an expense group so the
		 * group-kind rule stays quiet and the planning gate is the only error.
		 */
		function zeroBasedWith(
			section:
				| "forecastPlanEntries"
				| "forecastRolloverMoves"
				| "forecastRolloverResets",
		): string {
			const { budgetId } = seedForecastBudget(db, ownerId);
			const backup = JSON.parse(backupOf(budgetId));
			// What a Zero-Based row always stores in place of Forecast metadata (the Budget's layout too, below).
			const notForecast = {
				...ROLLOVER_NOT_CONFIGURED,
				flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			};
			return JSON.stringify({
				...backup,
				budget: {
					...backup.budget,
					...ROLLOVER_NOT_CONFIGURED,
					mode: "zero_based",
					forecastLayout: "flex",
					flexLayoutInitialized: false,
				},
				groups: backup.groups.map((g: { kind: string }) => ({
					...g,
					...notForecast,
					budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
					kind: g.kind === "income" ? "expense" : g.kind,
				})),
				categories: backup.categories.map((c: object) => ({
					...c,
					...notForecast,
				})),
				forecastPlanEntries: [],
				forecastRolloverMoves: [],
				forecastRolloverResets: [],
				[section]: backup[section],
			});
		}

		it("Planned in a Zero-Based budget", async () => {
			await blocked(zeroBasedWith("forecastPlanEntries"), [
				"This Zero-Based Mode Budget has Planned amounts, which only Forecast Mode uses.",
			]);
		});

		it("Move Rollovers in a Zero-Based budget", async () => {
			await blocked(zeroBasedWith("forecastRolloverMoves"), [
				"This Zero-Based Mode Budget has Move Rollovers, which only Forecast Mode uses.",
			]);
		});

		it("Reset Rollovers in a Zero-Based budget", async () => {
			await blocked(zeroBasedWith("forecastRolloverResets"), [
				"This Zero-Based Mode Budget has Reset Rollovers, which only Forecast Mode uses.",
			]);
		});

		it("a Reference Monthly Income in a Forecast budget", async () => {
			const { budgetId } = seedForecastBudget(db, ownerId);
			const backup = JSON.parse(backupOf(budgetId));
			backup.budget.referenceMonthlyIncome = 500_000;
			await blocked(JSON.stringify(backup), [
				"The Budget: Reference Monthly Income is only available in Zero-Based Mode",
			]);
		});

		it.each([
			[
				"a Forecast Layout other than Flex",
				{ forecastLayout: "category" },
				"The Budget: Category Layout is only allowed in Forecast Mode",
			],
			[
				"an initialized Flex Layout",
				{ flexLayoutInitialized: true },
				"The Budget: An initialized Flex Layout is only allowed in Forecast Mode",
			],
		])("%s in a Zero-Based budget", async (_label, settings, error) => {
			const backup = JSON.parse(zeroBasedWith("forecastPlanEntries"));
			backup.forecastPlanEntries = [];
			Object.assign(backup.budget, settings);
			await blocked(JSON.stringify(backup), [error]);
		});

		it("Assigned in a Forecast budget, with one error for several rows", async () => {
			const { budgetId } = seedForecastBudget(db, ownerId);
			const backup = JSON.parse(backupOf(budgetId));
			const [first, second] = backup.categories;
			const assigned = (id: string, categoryId: string) => ({
				id,
				categoryId,
				month: "2026-03",
				assigned: 10_000,
				createdAt: backup.exportedAt,
				updatedAt: backup.exportedAt,
			});

			await blocked(
				JSON.stringify({
					...backup,
					monthlyBudgets: [
						assigned("assigned-1", first.id),
						assigned("assigned-2", second.id),
					],
				}),
				[
					"This Forecast Mode Budget has Assigned amounts, which only Zero-Based Mode uses.",
				],
			);
		});
	});

	it("restores a formatVersion 2 backup, made before Forecast planning was exported, with a warning", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const older = backupAtVersion(JSON.parse(backupOf(budgetId)), 2);
		const contents = JSON.stringify(older);

		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([
			{
				code: "forecast_planning_not_restored",
				message:
					"This backup was made before OpenBudget saved Forecast planning, so Planned amounts, Move Rollovers and Reset Rollovers aren't restored. Set Planned again in the new Budget.",
			},
		]);
		const restored = await service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Older",
		});

		const april = forecastGrid(db, restored.id).find(
			(m) => m.month === "2026-04",
		);
		expect(april?.rows.every((row) => row.planned === 0)).toBe(true);
		// A Zero-Based budget never had Forecast planning to lose.
		const zeroBased = JSON.stringify({
			...older,
			budget: { ...(older.budget as object), mode: "zero_based" },
		});
		expect(
			(await service.preview({ source: SOURCE, contents: zeroBased })).warnings,
		).toEqual([]);
	});

	it("blocks a formatVersion 2 backup that has a Forecast planning section", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const full = JSON.parse(backupOf(budgetId));
		const backup = {
			...backupAtVersion(full, 2),
			forecastPlanEntries: full.forecastPlanEntries,
			forecastRolloverResets: full.forecastRolloverResets,
		};

		const preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(backup),
		});

		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			"This backup is damaged: formatVersion 2 backups can't have Planned amounts and Reset Rollovers.",
		]);
	});

	it("blocks a formatVersion 3 backup that lacks a Forecast planning section", async () => {
		const { budgetId } = seedForecastBudget(db, ownerId);
		const damaged = backupAtVersion(JSON.parse(backupOf(budgetId)), 3);
		delete damaged.forecastRolloverResets;

		const preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(damaged),
		});

		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			"This backup is damaged: forecastRolloverResets is invalid (Invalid input: expected array, received undefined).",
		]);
	});
});
