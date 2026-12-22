import { and, eq } from "drizzle-orm";
import { financialAccount } from "@/db/schema";
import {
	addDays,
	addMonths,
	type BudgetMode,
	DASHBOARD_ACCOUNT_FAMILIES,
	DASHBOARD_ACCOUNT_FAMILY_LABELS,
	DASHBOARD_WIDGET_LABELS,
	type DashboardAccountFamily,
	type DashboardWidgetId,
	type Day,
	lastDayOfMonth,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import {
	classifyDashboardAccountFamily,
	type DashboardAccountFamilySummary,
	type DashboardAccountsSummaryPayload,
	type DashboardBudgetSnapshotForecastCategory,
	type DashboardBudgetSnapshotForecastFlex,
	type DashboardBudgetSnapshotPayload,
	type DashboardBudgetSnapshotZeroBased,
	type DashboardCashFlowPayload,
	type DashboardNetWorthPayload,
	type DashboardRecentTransactionsPayload,
	type DashboardResponse,
	type DashboardUpcomingRecurringPayload,
	type DashboardWidgetMeta,
	type DashboardWidgetPayloads,
	getDefaultDashboardPreferences,
	normalizeDashboardPreferences,
} from "@/lib/contracts/dashboard";
import { recurringOccurrenceType } from "@/lib/contracts/recurring";
import {
	reportChange,
	reportSavingsRate,
} from "@/lib/contracts/report-comparison";
import type { ReportPeriod } from "@/lib/contracts/report-period";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import { AccountService } from "./account-service";
import { BudgetGridService } from "./budget-grid-service";
import {
	readStoredPreferenceRow,
	requireBudgetForMember,
} from "./dashboard-preferences-service";
import {
	createDashboardProviders,
	type DashboardProviders,
} from "./dashboard-providers";
import { ForecastPlanningService } from "./forecast-planning-service";
import type { LedgerDb } from "./payee-service";
import { RecurringService } from "./recurring-service";
import { ReportService } from "./report-service";
import { ReviewQueueService } from "./review-queue-service";
import { ScheduledTransactionService } from "./scheduled-transaction-service";
import { TransactionService } from "./transaction-service";

interface DashboardWidgetContext {
	db: LedgerDb;
	budgetId: string;
	mode: BudgetMode;
	currency: string;
	timezone: string;
	now: Date;
	today: Day;
	month: Month;
	reports: ReportService;
	providers: DashboardProviders;
	ensureScheduledCatchUp: () => void;
}

type RegisteredDashboardWidgetId = keyof DashboardWidgetPayloads;

interface DashboardWidgetDefinition<
	K extends RegisteredDashboardWidgetId = RegisteredDashboardWidgetId,
> {
	id: K;
	description: (ctx: DashboardWidgetContext) => string;
	isEligible?: (ctx: DashboardWidgetContext) => boolean;
	load: (
		ctx: DashboardWidgetContext,
	) =>
		| NonNullable<DashboardWidgetPayloads[K]>
		| Promise<NonNullable<DashboardWidgetPayloads[K]>>;
}

function loadZeroBasedBudgetSnapshot(
	ctx: DashboardWidgetContext,
): DashboardBudgetSnapshotZeroBased {
	const grid = new BudgetGridService(ctx.db).getGridData(
		ctx.budgetId,
		ctx.month,
	);
	let overspentCount = 0;
	let underfundedCount = 0;
	let totalUnderfunded = 0;
	let totalTargets = 0;
	let activeTargets = 0;
	let fundedTargets = 0;
	let fundedTotal = 0;

	for (const group of grid.groups) {
		for (const cat of group.categories) {
			if (!group.isHidden && !cat.isHidden) {
				if (cat.available < 0) overspentCount++;
				if (cat.plan.needed > 0) {
					underfundedCount++;
					totalUnderfunded += cat.plan.needed;
				}
			}
			if (cat.plan.target !== null && cat.plan.targetProgress !== null) {
				totalTargets++;
				if (!cat.plan.targetSnoozed) {
					activeTargets++;
					const { baseline, shortfall } = cat.plan.targetProgress;
					if (shortfall === 0) fundedTargets++;
					fundedTotal += Math.max(0, baseline - shortfall);
				}
			}
		}
	}

	const summary = grid.targetsSummary;
	const currentMonthTotal = summary?.currentMonthTotal ?? 0;
	const snoozedCount = summary?.snoozedCount ?? 0;
	const snoozedSubtotal = summary?.snoozedSubtotal ?? 0;
	const activeTargetTotal = Math.max(0, currentMonthTotal - snoozedSubtotal);
	const progressPercent =
		activeTargetTotal > 0
			? Math.min(100, Math.round((fundedTotal / activeTargetTotal) * 100))
			: activeTargets > 0
				? 100
				: 0;

	return {
		mode: "zero_based",
		month: ctx.month,
		readyToAssign: grid.readyToAssign,
		overspentCount,
		underfundedCount,
		totalUnderfunded,
		targets: {
			totalCount: totalTargets,
			activeCount: activeTargets,
			fundedCount: fundedTargets,
			currentMonthTotal,
			activeTargetTotal,
			fundedTotal,
			progressPercent,
			snoozedCount,
			snoozedSubtotal,
			nextMonthTotal: summary?.nextMonthTotal ?? null,
			referenceMonthlyIncome: summary?.referenceMonthlyIncome ?? null,
			incomeDelta: summary?.incomeDelta ?? null,
		},
	};
}

function loadForecastBudgetSnapshot(
	ctx: DashboardWidgetContext,
): DashboardBudgetSnapshotPayload {
	const summary = new ForecastPlanningService(ctx.db).getMonth(
		ctx.budgetId,
		ctx.month,
	);
	const allRows = [...summary.rows, ...summary.hiddenActiveCategories];

	let flex: DashboardBudgetSnapshotForecastFlex | null = null;
	let category: DashboardBudgetSnapshotForecastCategory | null = null;

	if (summary.layout === "flex") {
		const flexRow = summary.rows.find(
			(row) => row.target.kind === "flex_budget",
		);
		let fixedPlanned = 0;
		let nonMonthlyPlanned = 0;
		for (const row of allRows) {
			if (row.groupKind !== "expense") continue;
			if (row.flexBucket === "fixed") fixedPlanned += row.planned;
			else if (row.flexBucket === "non_monthly") {
				nonMonthlyPlanned += row.planned;
			}
		}
		const dayOfMonth = Number(ctx.today.slice(8, 10));
		const daysInMonth = Number(lastDayOfMonth(ctx.month).slice(8, 10));
		const monthProgressPercent = Math.round((dayOfMonth / daysInMonth) * 100);

		flex = {
			planned: flexRow?.planned ?? 0,
			actual: flexRow?.actual ?? 0,
			remaining: flexRow?.remaining ?? 0,
			rolloverActive: flexRow?.rolloverActive ?? false,
			rolloverCarry: flexRow?.rolloverCarry ?? 0,
			fixedPlanned,
			nonMonthlyPlanned,
			pacing: {
				today: ctx.today,
				dayOfMonth,
				daysInMonth,
				monthProgressPercent,
			},
		};
	} else {
		const allExpenseRows = allRows.filter((row) => row.groupKind === "expense");
		let expensePlanned = 0;
		let expenseActual = 0;
		let expenseRolloverCarry = 0;
		let expenseRemaining = 0;
		let overBudgetCount = 0;
		let onTrackCount = 0;
		for (const row of allExpenseRows) {
			expensePlanned += row.planned;
			expenseActual += row.actual;
			if (row.rolloverActive) {
				expenseRolloverCarry += row.rolloverCarry;
			}
			expenseRemaining += row.remaining;
			if (row.remaining < 0) overBudgetCount++;
			else onTrackCount++;
		}
		category = {
			expensePlanned,
			expenseActual,
			expenseRolloverCarry,
			expenseRemaining,
			overBudgetCount,
			onTrackCount,
			totalCategoryCount: allExpenseRows.length,
		};
	}

	return {
		mode: "forecast",
		month: ctx.month,
		layout: summary.layout,
		leftToBudget: summary.totals.leftToBudget,
		expectedIncome: summary.totals.expectedIncome,
		plannedExpenses: summary.totals.plannedExpenses,
		plannedGoals: summary.totals.plannedGoals,
		actualIncome: summary.totals.actualIncome,
		actualExpenses: summary.totals.actualExpenses,
		flex,
		category,
	};
}

function loadBudgetSnapshot(
	ctx: DashboardWidgetContext,
): DashboardBudgetSnapshotPayload {
	ctx.ensureScheduledCatchUp();
	return ctx.mode === "zero_based"
		? loadZeroBasedBudgetSnapshot(ctx)
		: loadForecastBudgetSnapshot(ctx);
}

function loadAccountsSummary(
	ctx: DashboardWidgetContext,
): DashboardAccountsSummaryPayload {
	ctx.ensureScheduledCatchUp();
	const accounts = new AccountService(ctx.db).list(ctx.budgetId);
	const totals = new Map<
		DashboardAccountFamily,
		{ balance: number; accountCount: number }
	>(
		DASHBOARD_ACCOUNT_FAMILIES.map((family) => [
			family,
			{ balance: 0, accountCount: 0 },
		]),
	);

	let totalBalance = 0;
	let openAccountCount = 0;
	for (const account of accounts) {
		if (account.closed) continue;
		const family = classifyDashboardAccountFamily(account);
		const bucket = totals.get(family);
		if (bucket) {
			bucket.balance += account.workingBalance;
			bucket.accountCount += 1;
		}
		totalBalance += account.workingBalance;
		openAccountCount += 1;
	}

	const families: DashboardAccountFamilySummary[] =
		DASHBOARD_ACCOUNT_FAMILIES.map((family) => {
			const bucket = totals.get(family) ?? { balance: 0, accountCount: 0 };
			return {
				family,
				label: DASHBOARD_ACCOUNT_FAMILY_LABELS[family],
				balance: bucket.balance,
				accountCount: bucket.accountCount,
			};
		});

	return {
		totalBalance,
		openAccountCount,
		families,
	};
}

/** The window both trend bands cover, ending with the current month. */
const TREND_PERIOD: ReportPeriod = {
	kind: "relative",
	preset: "last_6_months",
};

async function loadNetWorth(
	ctx: DashboardWidgetContext,
): Promise<DashboardNetWorthPayload> {
	ctx.ensureScheduledCatchUp();
	const report = await ctx.reports.getNetWorth(ctx.budgetId, TREND_PERIOD);
	// The window includes today, so it has a point for each of its months.
	const first = report.points[0];
	const latest = report.points[report.points.length - 1];
	return {
		netWorth: latest.netWorth,
		change: {
			...reportChange(latest.netWorth, first.netWorth),
			sinceMonth: first.month,
		},
		families: latest.families.map(({ family, assets, liabilities }) => ({
			family,
			label: DASHBOARD_ACCOUNT_FAMILY_LABELS[family],
			netWorth: assets - liabilities,
		})),
		points: report.points.map(({ month, isToday, netWorth }) => ({
			month,
			isToday,
			netWorth,
		})),
	};
}

function loadCashFlow(ctx: DashboardWidgetContext): DashboardCashFlowPayload {
	ctx.ensureScheduledCatchUp();
	const { rows } = ctx.reports.getIncomeExpense(ctx.budgetId, TREND_PERIOD);
	const current = rows[rows.length - 1];
	return {
		...current,
		savingsRate: reportSavingsRate(current),
		months: rows,
	};
}

/** How far Upcoming Recurring looks back for missed occurrences, and ahead. */
const UPCOMING_RECURRING_DAYS = 30;

/**
 * The Missed and Upcoming / Due occurrences around today, as the Recurring page
 * resolves them. A schedule with a missed occurrence is behind: its later,
 * not yet due occurrences wait until it is caught up.
 */
function loadUpcomingRecurring(
	ctx: DashboardWidgetContext,
): DashboardUpcomingRecurringPayload {
	ctx.ensureScheduledCatchUp();
	const from = addDays(ctx.today, -UPCOMING_RECURRING_DAYS);
	const through = addDays(ctx.today, UPCOMING_RECURRING_DAYS);
	const recurring = new RecurringService(ctx.db);
	const open = [];
	for (
		let month = monthFromDay(from);
		month <= monthFromDay(through);
		month = addMonths(month, 1)
	) {
		for (const occurrence of recurring.getMonth(ctx.budgetId, month, ctx.now)
			.occurrences) {
			const { dueDate, status } = occurrence;
			if (dueDate < from || dueDate > through) continue;
			if (status === "missed" || status === "upcoming") open.push(occurrence);
		}
	}
	const behind = new Set(
		open
			.filter(({ status }) => status === "missed")
			.map(({ scheduleId }) => scheduleId),
	);
	const occurrences = open.filter(
		({ scheduleId, dueDate }) =>
			dueDate <= ctx.today || !behind.has(scheduleId),
	);
	return {
		through,
		totalDue: occurrences.reduce(
			(total, occurrence) =>
				recurringOccurrenceType(occurrence) === "income"
					? total
					: total + Math.abs(occurrence.expectedAmount),
			0,
		),
		occurrences,
	};
}

function loadGoalsProgress(ctx: DashboardWidgetContext) {
	// Scheduled postings move the balances that fund and owe on Goals.
	ctx.ensureScheduledCatchUp();
	return ctx.providers.goals.load(ctx.budgetId, ctx.now);
}

const RECENT_TRANSACTIONS_LIMIT = 5;

function loadRecentTransactions(
	ctx: DashboardWidgetContext,
): DashboardRecentTransactionsPayload {
	ctx.ensureScheduledCatchUp();
	const { transactions } = new TransactionService(ctx.db).list(ctx.budgetId, {
		isHidden: false,
		limit: RECENT_TRANSACTIONS_LIMIT,
	});
	const closedAccountIds = new Set(
		ctx.db
			.select({ id: financialAccount.id })
			.from(financialAccount)
			.where(
				and(
					eq(financialAccount.budgetId, ctx.budgetId),
					eq(financialAccount.closed, true),
				),
			)
			.all()
			.map(({ id }) => id),
	);
	return {
		needsReviewCount: new ReviewQueueService(ctx.db).total(ctx.budgetId),
		transactions: transactions.map((row) => ({
			id: row.id,
			date: row.date,
			amount: row.amount,
			accountName: row.accountName,
			payeeName: row.payeeName,
			categoryName: row.categoryName,
			reviewStatus: row.reviewStatus,
			entryKind: row.entryKind,
			isTransfer: row.transferTransactionId !== null,
			splitCount: row.splits.length,
			accountClosed: closedAccountIds.has(row.accountId),
		})),
	};
}

/**
 * Internal widget registry for the visible-only Dashboard aggregator.
 * Subsequent widget slices plug in by registering a definition here.
 */
const DASHBOARD_WIDGET_REGISTRY: ReadonlyMap<
	DashboardWidgetId,
	DashboardWidgetDefinition
> = new Map<DashboardWidgetId, DashboardWidgetDefinition>([
	[
		"budget_snapshot",
		{
			id: "budget_snapshot",
			description: (ctx) =>
				ctx.mode === "zero_based"
					? "Ready to Assign, overspent and underfunded counts, and Targets Summary progress."
					: "Left to Budget, Expected Income vs. Planned Expenses, and monthly spending progress.",
			load: loadBudgetSnapshot,
		},
	],
	[
		"net_worth",
		{
			id: "net_worth",
			description: () =>
				"Net Worth across Budget and Tracking Accounts over the last six months.",
			load: loadNetWorth,
		},
	],
	[
		"cash_flow",
		{
			id: "cash_flow",
			description: () =>
				"This month's income, expenses, and Savings Rate, with a six-month comparison.",
			load: loadCashFlow,
		},
	],
	[
		"accounts_summary",
		{
			id: "accounts_summary",
			description: () =>
				"Open account balances rolled up across Cash, Credit Cards, and Tracking families.",
			load: loadAccountsSummary,
		},
	],
	[
		"goals_progress",
		{
			id: "goals_progress",
			description: () =>
				"Funding progress, monthly Planned contributions, and status of active Goals.",
			// Mode eligibility is settled before this, in the preferences' order.
			isEligible: (ctx) => ctx.providers.goals.countActive(ctx.budgetId) > 0,
			load: loadGoalsProgress,
		},
	],
	[
		"investments_summary",
		{
			id: "investments_summary",
			description: () =>
				"Portfolio value, unrealized gain/loss, and asset allocation of open Investment Accounts.",
			isEligible: (ctx) =>
				ctx.providers.investments.countOpenAccounts(ctx.budgetId) > 0,
			load: (ctx) => {
				ctx.ensureScheduledCatchUp();
				return ctx.providers.investments.load(ctx.budgetId, ctx.now);
			},
		},
	],
	[
		"upcoming_recurring",
		{
			id: "upcoming_recurring",
			description: () =>
				"Missed Scheduled Transactions and those due in the next 30 days.",
			load: loadUpcomingRecurring,
		},
	],
	[
		"recent_transactions",
		{
			id: "recent_transactions",
			description: () =>
				"The latest register rows and a shortcut to the Review Queue.",
			load: loadRecentTransactions,
		},
	],
]);

async function assignPayload<K extends RegisteredDashboardWidgetId>(
	payloads: DashboardWidgetPayloads,
	definition: DashboardWidgetDefinition<K>,
	ctx: DashboardWidgetContext,
): Promise<void> {
	payloads[definition.id] = await definition.load(ctx);
}

export class DashboardService {
	private readonly providers: DashboardProviders;

	constructor(
		private readonly db: LedgerDb,
		private readonly fxRates: FxRateRefresher = createFxRateService(db),
		providers: Partial<DashboardProviders> = {},
	) {
		this.providers = {
			...createDashboardProviders(db, fxRates),
			...providers,
		};
	}

	/**
	 * The member's dashboard. When the Accounts Summary widget is shown, today's
	 * FX rates are cached first so its balances include foreign-currency Holdings.
	 */
	async getDashboard(
		userId: string,
		budgetId: string,
		options?: { now?: Date },
	): Promise<DashboardResponse> {
		const budgetRow = requireBudgetForMember(this.db, userId, budgetId);
		const stored = readStoredPreferenceRow(this.db, userId, budgetId);
		const preferences = stored
			? normalizeDashboardPreferences(stored, budgetRow.mode)
			: getDefaultDashboardPreferences(budgetRow.mode);

		const now = options?.now ?? new Date();
		const today = getTodayInTimezone(budgetRow.timezone, now);
		const month = monthFromDay(today);

		let caughtUp = false;
		const ctx: DashboardWidgetContext = {
			db: this.db,
			budgetId: budgetRow.id,
			mode: budgetRow.mode,
			currency: budgetRow.currency,
			timezone: budgetRow.timezone,
			now,
			today,
			month,
			reports: new ReportService(this.db, undefined, this.fxRates, () => now),
			providers: this.providers,
			ensureScheduledCatchUp: () => {
				if (caughtUp) return;
				caughtUp = true;
				new ScheduledTransactionService(this.db).catchUp(budgetRow.id, now);
			},
		};

		const hiddenSet = new Set<DashboardWidgetId>(preferences.hiddenWidgetIds);
		if (!hiddenSet.has("accounts_summary")) {
			await this.fxRates.refreshBudgetRates(budgetRow.id);
		}
		const widgets: DashboardWidgetMeta[] = [];
		const payloads: DashboardWidgetPayloads = {};

		for (const widgetId of preferences.widgetOrder) {
			const definition = DASHBOARD_WIDGET_REGISTRY.get(widgetId);
			if (!definition) continue;
			if (definition.isEligible && !definition.isEligible(ctx)) continue;

			const visible = !hiddenSet.has(widgetId);
			widgets.push({
				id: widgetId,
				label: DASHBOARD_WIDGET_LABELS[widgetId],
				description: definition.description(ctx),
				visible,
			});

			if (visible) {
				await assignPayload(payloads, definition, ctx);
			}
		}

		return {
			budgetId: budgetRow.id,
			mode: budgetRow.mode,
			currency: budgetRow.currency,
			month,
			today,
			preferences,
			widgets,
			payloads,
		};
	}
}
