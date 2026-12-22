import { and, eq } from "drizzle-orm";
import { budgetMember, userBudgetDashboardPref } from "@/db/schema";
import { BUDGET_MODE_LABELS, type BudgetMode } from "@/lib/contracts/common";
import {
	type DashboardPreferences,
	findModeIneligibleDashboardWidgets,
	getDefaultDashboardPreferences,
	normalizeDashboardPreferences,
	type UpdateDashboardPreferencesInput,
	updateDashboardPreferencesInput,
} from "@/lib/contracts/dashboard";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	ServiceError,
} from "./payee-service";

export class DashboardPreferencesError extends ServiceError {
	constructor(status: ServiceError["status"], message: string) {
		super(status, message);
		this.name = "DashboardPreferencesError";
	}
}

export function requireBudgetForMember(
	db: DbExecutor,
	userId: string,
	budgetId: string,
) {
	const budgetRow = requireBudget(db, budgetId);
	const member = db
		.select({ id: budgetMember.id })
		.from(budgetMember)
		.where(
			and(eq(budgetMember.budgetId, budgetId), eq(budgetMember.userId, userId)),
		)
		.get();
	if (!member) {
		throw new DashboardPreferencesError(403, "Forbidden");
	}
	return budgetRow;
}

export function readStoredPreferenceRow(
	db: DbExecutor,
	userId: string,
	budgetId: string,
) {
	return db
		.select({
			id: userBudgetDashboardPref.id,
			defaultLandingTab: userBudgetDashboardPref.defaultLandingTab,
			widgetOrder: userBudgetDashboardPref.widgetOrder,
			hiddenWidgetIds: userBudgetDashboardPref.hiddenWidgetIds,
		})
		.from(userBudgetDashboardPref)
		.where(
			and(
				eq(userBudgetDashboardPref.userId, userId),
				eq(userBudgetDashboardPref.budgetId, budgetId),
			),
		)
		.get();
}

/**
 * Fresh Start copies the initiating user's saved preferences onto the new
 * Budget, adapted to its mode. Without a saved row, the new Budget gets none.
 */
export function cloneDashboardPreference(
	tx: DbExecutor,
	{
		userId,
		sourceBudgetId,
		targetBudgetId,
		targetMode,
	}: {
		userId: string;
		sourceBudgetId: string;
		targetBudgetId: string;
		targetMode: BudgetMode;
	},
) {
	const stored = readStoredPreferenceRow(tx, userId, sourceBudgetId);
	if (!stored) return;
	const { defaultLandingTab, widgetOrder, hiddenWidgetIds } =
		normalizeDashboardPreferences(stored, targetMode);
	tx.insert(userBudgetDashboardPref)
		.values({
			id: generateId(),
			userId,
			budgetId: targetBudgetId,
			defaultLandingTab,
			widgetOrder,
			hiddenWidgetIds,
		})
		.run();
}

export class DashboardPreferencesService {
	constructor(private db: LedgerDb) {}

	get(userId: string, budgetId: string): DashboardPreferences {
		const budgetRow = requireBudgetForMember(this.db, userId, budgetId);
		const stored = readStoredPreferenceRow(this.db, userId, budgetId);
		if (!stored) {
			return getDefaultDashboardPreferences(budgetRow.mode);
		}
		return normalizeDashboardPreferences(stored, budgetRow.mode);
	}

	update(
		userId: string,
		budgetId: string,
		rawInput: UpdateDashboardPreferencesInput,
	): DashboardPreferences {
		const input = ledgerInput(updateDashboardPreferencesInput, rawInput);
		return this.db.transaction(
			(tx) => {
				const budgetRow = requireBudgetForMember(tx, userId, budgetId);
				const ineligible = findModeIneligibleDashboardWidgets(
					[...(input.widgetOrder ?? []), ...(input.hiddenWidgetIds ?? [])],
					budgetRow.mode,
				);
				if (ineligible.length > 0) {
					throw new DashboardPreferencesError(
						422,
						`Widget ${ineligible.join(", ")} is only available in ${BUDGET_MODE_LABELS.forecast}.`,
					);
				}

				const stored = readStoredPreferenceRow(tx, userId, budgetId);
				const current = stored
					? normalizeDashboardPreferences(stored, budgetRow.mode)
					: getDefaultDashboardPreferences(budgetRow.mode);

				const next = normalizeDashboardPreferences(
					{
						defaultLandingTab:
							input.defaultLandingTab ?? current.defaultLandingTab,
						widgetOrder: input.widgetOrder ?? current.widgetOrder,
						hiddenWidgetIds: input.hiddenWidgetIds ?? current.hiddenWidgetIds,
					},
					budgetRow.mode,
				);

				if (stored) {
					tx.update(userBudgetDashboardPref)
						.set({
							defaultLandingTab: next.defaultLandingTab,
							widgetOrder: next.widgetOrder,
							hiddenWidgetIds: next.hiddenWidgetIds,
							updatedAt: new Date(),
						})
						.where(eq(userBudgetDashboardPref.id, stored.id))
						.run();
				} else {
					tx.insert(userBudgetDashboardPref)
						.values({
							id: generateId(),
							userId,
							budgetId,
							defaultLandingTab: next.defaultLandingTab,
							widgetOrder: next.widgetOrder,
							hiddenWidgetIds: next.hiddenWidgetIds,
						})
						.run();
				}

				return next;
			},
			{ behavior: "immediate" },
		);
	}

	reset(userId: string, budgetId: string): DashboardPreferences {
		return this.db.transaction(
			(tx) => {
				const budgetRow = requireBudgetForMember(tx, userId, budgetId);
				tx.delete(userBudgetDashboardPref)
					.where(
						and(
							eq(userBudgetDashboardPref.userId, userId),
							eq(userBudgetDashboardPref.budgetId, budgetId),
						),
					)
					.run();
				return getDefaultDashboardPreferences(budgetRow.mode);
			},
			{ behavior: "immediate" },
		);
	}
}
