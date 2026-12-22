/**
 * A fixed June 2026 Zero-Based Budget for visual specs, with one Category per
 * **Available** status. Statuses come from `computeCategoryPlan`, so the
 * captures show what the server would report for these balances.
 */
import { vi } from "vitest";
import type { GridCategory, GridData, GridGroup } from "@/lib/contracts/budget";
import { upsertTargetInput } from "@/lib/contracts/planning";
import {
	targetDefinitionFromInput,
	toTargetSpec,
} from "@/lib/planning/target-definition";
import { computeCategoryPlan } from "@/lib/planning/target-progress";

export const VISUAL_MONTH = "2026-06";
export const VISUAL_DAY = "2026-06-15";
export const VISUAL_NOW = `${VISUAL_DAY}T12:00:00Z`;
export const VISUAL_BUDGET_ID = "visual";

interface CategoryFixture {
	readonly name: string;
	readonly assigned?: number;
	readonly activity?: number;
	readonly rollover?: number;
	readonly target?: unknown;
	readonly snoozed?: boolean;
	readonly scheduledOutflow?: number;
	readonly cashOverspent?: number;
	readonly creditOverspent?: number;
	/** Makes this the Credit Card Payment Category of a card with this debt. */
	readonly cardDebt?: number;
	readonly notes?: string;
}

function category(fixture: CategoryFixture, sortOrder: number): GridCategory {
	const id = fixture.name.toLowerCase().replaceAll(" ", "-");
	const assigned = fixture.assigned ?? 0;
	const activity = fixture.activity ?? 0;
	const rollover = fixture.rollover ?? 0;
	const available = rollover + assigned + activity;
	const scheduledOutflow = fixture.scheduledOutflow ?? 0;
	const creditOverspent = fixture.creditOverspent ?? 0;
	const isCardPayment = fixture.cardDebt !== undefined;
	return {
		id,
		name: fixture.name,
		sortOrder,
		isHidden: false,
		assigned,
		activity,
		available,
		rollover,
		notes: fixture.notes ?? null,
		linkedAccountId: isCardPayment ? `account-${id}` : null,
		cashOverspent: fixture.cashOverspent ?? 0,
		creditOverspent,
		plan: computeCategoryPlan({
			target: fixture.target
				? toTargetSpec(
						targetDefinitionFromInput(upsertTargetInput.parse(fixture.target)),
					)
				: null,
			cardPayment:
				fixture.cardDebt === undefined
					? undefined
					: { debt: fixture.cardDebt, creditOverspent: 8_000 },
			targetSnoozed: fixture.snoozed ?? false,
			month: VISUAL_MONTH,
			assigned,
			available,
			activity,
			scheduledOutflow,
			scheduledCount: scheduledOutflow > 0 ? 1 : 0,
		}),
	};
}

function sum(
	categories: readonly GridCategory[],
	pick: (category: GridCategory) => number,
): number {
	return categories.reduce((total, item) => total + pick(item), 0);
}

function group(
	name: string,
	sortOrder: number,
	fixtures: readonly CategoryFixture[],
): GridGroup {
	const categories = fixtures.map(category);
	return {
		id: name.toLowerCase().replaceAll(" ", "-"),
		name,
		sortOrder,
		isHidden: false,
		assigned: sum(categories, (item) => item.assigned),
		activity: sum(categories, (item) => item.activity),
		available: sum(categories, (item) => item.available),
		categories,
	};
}

const monthly = (amount: number, rolloverBehavior = "refill_up_to") => ({
	cadence: "monthly",
	rolloverBehavior,
	amount,
});

export function zeroBasedGrid({
	readyToAssign = 125_000,
}: {
	readyToAssign?: number;
} = {}): GridData {
	const groups = [
		group("Monthly Bills", 0, [
			{ name: "Rent", assigned: 150_000, target: monthly(150_000) },
			{ name: "Internet", assigned: 10_000, target: monthly(25_000) },
			{ name: "Electricity", assigned: 4_000, scheduledOutflow: 12_000 },
		]),
		group("Everyday Spending", 1, [
			{
				name: "Groceries",
				assigned: 30_000,
				activity: -34_500,
				cashOverspent: 4_500,
				target: monthly(40_000),
				notes: "Weekly shop plus the farmers market.",
			},
			{
				name: "Dining Out",
				assigned: 2_000,
				activity: -10_000,
				creditOverspent: 8_000,
			},
			{
				name: "Vacation",
				assigned: 5_000,
				rollover: 35_000,
				target: monthly(20_000, "set_aside"),
				snoozed: true,
			},
			{ name: "Household Supplies" },
		]),
		group("Credit Card Payments", 2, [
			{
				name: "Visa Signature",
				assigned: 5_000,
				rollover: 15_000,
				cardDebt: 45_000,
				target: {
					cadence: "custom",
					rolloverBehavior: "cc_payoff_by_date",
					targetDate: "2026-10-01",
				},
			},
		]),
	];
	const categories = groups.flatMap((item) => item.categories);
	const totalAssigned = sum(categories, (item) => item.assigned);
	return {
		month: VISUAL_MONTH,
		currency: "USD",
		groups,
		readyToAssign,
		readyToAssignBreakdown: {
			inflows: readyToAssign + totalAssigned,
			leftoverFromPriorMonth: 0,
			assignedThisMonth: -totalAssigned,
			assignedInFuture: 0,
			priorCashOverspent: 0,
			stealingFromFuture: 0,
		},
		summary: {
			leftoverFromLastMonth: sum(categories, (item) => item.rollover),
			totalAssigned,
			totalActivity: sum(categories, (item) => item.activity),
			totalAvailable: sum(categories, (item) => item.available),
			totalUnderfunded: sum(categories, (item) => item.plan.needed),
		},
		targetsSummary: {
			currentMonthTotal: 253_750,
			snoozedCount: 1,
			snoozedSubtotal: 20_000,
			nextMonthTotal: 271_000,
			referenceMonthlyIncome: 420_000,
			incomeDelta: 166_250,
		},
	};
}

/** Answers the reads the Budget workspace makes; any other request throws. */
export function stubZeroBasedBudgetApi(grid: GridData): void {
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = new URL(String(input), location.origin);
		const path = url.pathname.replace(`/api/budgets/${VISUAL_BUDGET_ID}/`, "");
		if (path === "grid") return Response.json(grid);
		if (path === "focused-views" || path === "recent-moves")
			return Response.json([]);
		throw new Error(`Unexpected visual request: ${url.pathname}`);
	});
}
