import { and, eq } from "drizzle-orm";
import { category, categoryGroup } from "@/db/schema";
import type { BudgetRole, FlexBucket, Month } from "@/lib/contracts/common";
import {
	type ForecastPlanTarget,
	forecastPlanTargetKey,
	type RolloverResult,
	type RolloverSettings,
	type SetRolloverInput,
} from "@/lib/contracts/forecast";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import {
	planRolloverChange,
	planRolloverDefault,
} from "@/lib/planning/forecast-rollover";
import { requireForecastPlanning } from "./forecast-guards";
import type { LedgerQueryDb } from "./ledger-line-items";
import { type DbExecutor, ServiceError } from "./payee-service";

/** Stored Rollover settings plus whether anyone set them explicitly. */
interface StoredRollover {
	settings: RolloverSettings;
	configured: boolean;
}

const rolloverFields = {
	enabled: category.rolloverEnabled,
	configured: category.rolloverConfigured,
	startMonth: category.rolloverStartMonth,
	startBalance: category.rolloverStartBalance,
	disabledFromMonth: category.rolloverDisabledFromMonth,
};

function toStored(row: {
	enabled: boolean;
	configured: boolean;
	startMonth: Month | null;
	startBalance: number;
	disabledFromMonth: Month | null;
}): StoredRollover {
	const { configured, ...settings } = row;
	return { settings, configured };
}

/**
 * Every Rollover-capable target of a budget with its settings, keyed by
 * `forecastPlanTargetKey`. Targets without Rollover ever set are left out.
 */
export function loadRolloverSettings(
	db: DbExecutor,
	budgetId: string,
): Map<string, RolloverSettings> {
	const rows = db
		.select({ categoryId: category.id, ...rolloverFields })
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(categoryGroup.budgetId, budgetId))
		.all();
	const result = new Map<string, RolloverSettings>();
	for (const { categoryId, ...row } of rows) {
		const { settings } = toStored(row);
		if (settings.startMonth === null) continue;
		result.set(
			forecastPlanTargetKey({ kind: "category", categoryId }),
			settings,
		);
	}
	return result;
}

/**
 * Reads an expense Category's Rollover. 404 when the Category is not in the
 * budget, 422 for income or credit card payment Categories, which have none.
 */
function readRollover(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
): StoredRollover {
	if (target.kind !== "category") {
		throw new ServiceError(422, "Only Category Rollover can be set");
	}
	const row = tx
		.select({ groupKind: categoryGroup.kind, ...rolloverFields })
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

function writeRollover(
	tx: DbExecutor,
	target: ForecastPlanTarget,
	{ settings, configured }: StoredRollover,
): void {
	if (target.kind !== "category") {
		throw new ServiceError(422, "Only Category Rollover can be set");
	}
	tx.update(category)
		.set({
			rolloverEnabled: settings.enabled,
			rolloverConfigured: configured,
			rolloverStartMonth: settings.startMonth,
			rolloverStartBalance: settings.startBalance,
			rolloverDisabledFromMonth: settings.disabledFromMonth,
		})
		.where(eq(category.id, target.categoryId))
		.run();
}

/**
 * Applies the Flex Bucket's Rollover default (on for Non-Monthly, off for
 * Fixed and Flex) when the target's Rollover was never set explicitly.
 * Category creation and every Flex Bucket write call this with the budget's
 * current month; callers own guards and the transaction.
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
	if (next) writeRollover(tx, target, { settings: next, configured: false });
}

/** Forecast Mode **Rollover** settings writes. */
export class ForecastRolloverService {
	constructor(private readonly db: LedgerQueryDb) {}

	/**
	 * Turns Rollover on from a start month with an optional signed starting
	 * balance, or off from a month (default: the current month in the budget's
	 * timezone) without changing earlier months.
	 */
	setRollover(
		budgetId: string,
		input: SetRolloverInput,
		actorRole: BudgetRole,
		now = new Date(),
	): RolloverResult {
		return this.db.transaction((tx) => {
			const { timezone } = requireForecastPlanning(tx, budgetId, {
				writeAs: actorRole,
			});
			const current = readRollover(tx, budgetId, input.target);
			if (!input.enabled && !current.settings.enabled) {
				throw new ServiceError(422, "Rollover is already off");
			}
			const settings = planRolloverChange(
				current.settings,
				input,
				currentBudgetMonth(timezone, now),
			);
			writeRollover(tx, input.target, { settings, configured: true });
			return { target: input.target, settings };
		});
	}
}
