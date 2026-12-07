import { and, eq } from "drizzle-orm";
import {
	budget,
	category,
	categoryGroup,
	forecastRolloverAdjustment,
} from "@/db/schema";
import type { BudgetRole, FlexBucket, Month } from "@/lib/contracts/common";
import {
	type ForecastPlanTarget,
	forecastPlanTargetKey,
	type RolloverResult,
	type RolloverSettings,
	type SetRolloverInput,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import {
	planRolloverChange,
	planRolloverDefault,
	type RolloverAdjustment,
} from "@/lib/planning/forecast-rollover";
import {
	requireForecastExpenseGroup,
	requireForecastPlanning,
} from "./forecast-guards";
import type { LedgerQueryDb } from "./ledger-line-items";
import { type DbExecutor, ServiceError } from "./payee-service";

/** Stored Rollover settings plus whether anyone set them explicitly. */
interface StoredRollover {
	settings: RolloverSettings;
	configured: boolean;
}

/** Tables holding `rolloverColumns()`: one per Rollover target kind. */
type RolloverTable = typeof category | typeof categoryGroup | typeof budget;

function rolloverFields(table: RolloverTable) {
	return {
		enabled: table.rolloverEnabled,
		configured: table.rolloverConfigured,
		startMonth: table.rolloverStartMonth,
		startBalance: table.rolloverStartBalance,
		disabledFromMonth: table.rolloverDisabledFromMonth,
	};
}

interface StoredRolloverRow {
	enabled: boolean;
	configured: boolean;
	startMonth: Month | null;
	startBalance: number;
	disabledFromMonth: Month | null;
}

function toStored(row: StoredRolloverRow): StoredRollover {
	const { configured, ...settings } = row;
	return { settings, configured };
}

/**
 * Every Rollover-capable target of a budget with its settings, keyed by
 * `forecastPlanTargetKey`: Categories, Category Groups, and the Flex Budget.
 * Targets without Rollover ever set are left out. The month engine only
 * applies a target's Rollover while that target is a row of the active layout,
 * so a By Category group's or a By Group child's settings are kept but unused.
 */
export function loadRolloverSettings(
	db: DbExecutor,
	budgetId: string,
): Map<string, RolloverSettings> {
	const result = new Map<string, RolloverSettings>();
	const add = (target: ForecastPlanTarget, row: StoredRolloverRow) => {
		const { settings } = toStored(row);
		if (settings.startMonth === null) return;
		result.set(forecastPlanTargetKey(target), settings);
	};
	const categories = db
		.select({ categoryId: category.id, ...rolloverFields(category) })
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(categoryGroup.budgetId, budgetId))
		.all();
	for (const { categoryId, ...row } of categories) {
		add({ kind: "category", categoryId }, row);
	}
	const groups = db
		.select({ groupId: categoryGroup.id, ...rolloverFields(categoryGroup) })
		.from(categoryGroup)
		.where(eq(categoryGroup.budgetId, budgetId))
		.all();
	for (const { groupId, ...row } of groups) {
		add({ kind: "category_group", groupId }, row);
	}
	const flexBudget = db
		.select(rolloverFields(budget))
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (flexBudget) add({ kind: "flex_budget" }, flexBudget);
	return result;
}

/**
 * Every Move Rollover leg and Reset Rollover of a budget as engine
 * adjustments, keyed by `forecastPlanTargetKey`. Like Planned entries they are
 * sparse and an adjustment before a queried range still decides its carries,
 * so reads never filter by month.
 */
export function loadRolloverAdjustments(
	db: DbExecutor,
	budgetId: string,
): Map<string, RolloverAdjustment[]> {
	const rows = db
		.select({
			targetKey: forecastRolloverAdjustment.targetKey,
			kind: forecastRolloverAdjustment.kind,
			month: forecastRolloverAdjustment.month,
			amount: forecastRolloverAdjustment.amount,
		})
		.from(forecastRolloverAdjustment)
		.where(eq(forecastRolloverAdjustment.budgetId, budgetId))
		.all();
	const result = new Map<string, RolloverAdjustment[]>();
	for (const { targetKey, kind, month, amount } of rows) {
		const adjustment: RolloverAdjustment =
			kind === "move"
				? { kind, month, amount }
				: { kind, month, balance: amount };
		const list = result.get(targetKey);
		if (list) list.push(adjustment);
		else result.set(targetKey, [adjustment]);
	}
	return result;
}

/**
 * Stores one Rollover adjustment for `target`. A Reset replaces any earlier
 * Reset of the target in the same month; Move legs accumulate. Callers own
 * guards, validation, and the transaction.
 */
export function writeRolloverAdjustment(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
	adjustment: RolloverAdjustment,
): void {
	const targetKey = forecastPlanTargetKey(target);
	if (adjustment.kind === "reset") {
		tx.delete(forecastRolloverAdjustment)
			.where(
				and(
					eq(forecastRolloverAdjustment.budgetId, budgetId),
					eq(forecastRolloverAdjustment.targetKey, targetKey),
					eq(forecastRolloverAdjustment.kind, "reset"),
					eq(forecastRolloverAdjustment.month, adjustment.month),
				),
			)
			.run();
	}
	tx.insert(forecastRolloverAdjustment)
		.values({
			id: generateId(),
			budgetId,
			targetKind: target.kind,
			targetKey,
			categoryId: target.kind === "category" ? target.categoryId : null,
			categoryGroupId: target.kind === "category_group" ? target.groupId : null,
			kind: adjustment.kind,
			month: adjustment.month,
			amount:
				adjustment.kind === "move" ? adjustment.amount : adjustment.balance,
		})
		.run();
}

/**
 * Reads a target's Rollover. 404 when the Category or Category Group is not
 * in the budget; 422 for income or credit card payment Categories and groups,
 * which have none.
 */
function readRollover(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
): StoredRollover {
	switch (target.kind) {
		case "category": {
			const row = tx
				.select({ groupKind: categoryGroup.kind, ...rolloverFields(category) })
				.from(category)
				.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
				.where(
					and(
						eq(category.id, target.categoryId),
						eq(categoryGroup.budgetId, budgetId),
					),
				)
				.get();
			if (!row) throw new ServiceError(404, "Category not found");
			const { groupKind, ...stored } = row;
			if (groupKind !== "expense") {
				throw new ServiceError(422, "Only expense Categories have Rollover");
			}
			return toStored(stored);
		}
		case "category_group": {
			requireForecastExpenseGroup(
				tx,
				budgetId,
				target.groupId,
				"Only expense Category Groups have Rollover",
			);
			const row = tx
				.select(rolloverFields(categoryGroup))
				.from(categoryGroup)
				.where(eq(categoryGroup.id, target.groupId))
				.get();
			if (!row) throw new ServiceError(404, "Category Group not found");
			return toStored(row);
		}
		case "flex_budget": {
			const row = tx
				.select(rolloverFields(budget))
				.from(budget)
				.where(eq(budget.id, budgetId))
				.get();
			if (!row) throw new ServiceError(404, "Budget not found");
			return toStored(row);
		}
	}
}

function writeRollover(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
	{ settings, configured }: StoredRollover,
): void {
	const values = {
		rolloverEnabled: settings.enabled,
		rolloverConfigured: configured,
		rolloverStartMonth: settings.startMonth,
		rolloverStartBalance: settings.startBalance,
		rolloverDisabledFromMonth: settings.disabledFromMonth,
	};
	switch (target.kind) {
		case "category":
			tx.update(category)
				.set(values)
				.where(eq(category.id, target.categoryId))
				.run();
			return;
		case "category_group":
			tx.update(categoryGroup)
				.set(values)
				.where(eq(categoryGroup.id, target.groupId))
				.run();
			return;
		case "flex_budget":
			tx.update(budget).set(values).where(eq(budget.id, budgetId)).run();
			return;
	}
}

/**
 * Applies the Flex Bucket's Rollover default (on for Non-Monthly, off for
 * Fixed and Flex) when the target's Rollover was never set explicitly.
 * Category creation and every Flex Bucket write (Categories and Category
 * Groups) call this with the budget's current month; callers own guards and
 * the transaction.
 */
export function applyRolloverDefault(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
	bucket: FlexBucket,
	currentMonth: Month,
): void {
	const current = readRollover(tx, budgetId, target);
	if (current.configured) return;
	const next = planRolloverDefault(current.settings, bucket, currentMonth);
	if (next) {
		writeRollover(tx, budgetId, target, { settings: next, configured: false });
	}
}

/** Forecast Mode **Rollover** settings writes. */
export class ForecastRolloverService {
	constructor(private readonly db: LedgerQueryDb) {}

	/**
	 * Turns Rollover on from a start month with an optional signed starting
	 * balance, or off from a month (default: the current month in the budget's
	 * timezone) without changing earlier months. Targets: expense Categories,
	 * expense Category Groups (applied while `By Group`), and the Flex Budget
	 * (Flex Layout only, like its Planned).
	 */
	setRollover(
		budgetId: string,
		input: SetRolloverInput,
		actorRole: BudgetRole,
		now = new Date(),
	): RolloverResult {
		return this.db.transaction((tx) => {
			const { timezone, forecastLayout } = requireForecastPlanning(
				tx,
				budgetId,
				{ writeAs: actorRole },
			);
			if (input.target.kind === "flex_budget" && forecastLayout !== "flex") {
				throw new ServiceError(
					422,
					"The Flex Budget's Rollover can only be set in Flex Layout",
				);
			}
			const current = readRollover(tx, budgetId, input.target);
			if (!input.enabled && !current.settings.enabled) {
				throw new ServiceError(422, "Rollover is already off");
			}
			const settings = planRolloverChange(
				current.settings,
				input,
				currentBudgetMonth(timezone, now),
			);
			writeRollover(tx, budgetId, input.target, { settings, configured: true });
			return { target: input.target, settings };
		});
	}
}
