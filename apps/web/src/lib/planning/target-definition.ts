import type { TargetDefinition, TargetSpec } from "../contracts/budget";
import {
	type AccountType,
	type Day,
	type Month,
	monthFromDay,
	type TargetType,
} from "../contracts/common";
import {
	type UpsertTargetInput,
	upsertTargetInput,
} from "../contracts/planning";
import { resetAfterDueMonth } from "./dated-target-cycle";

const legacyMonthlyTypes = {
	set_aside: "monthly_funding",
	refill_up_to: "refill_up_to",
	have_balance: "balance",
} as const satisfies Record<string, TargetType>;

const legacyTargetBehaviors = {
	monthly_funding: "set_aside",
	refill_up_to: "refill_up_to",
	balance: "have_balance",
	balance_by_date: "have_balance",
	debt_payoff: "set_aside",
} as const satisfies Record<TargetType, TargetDefinition["rolloverBehavior"]>;

export function targetDefinitionFromInput(
	input: UpsertTargetInput,
	startMonth: Month | undefined = "startMonth" in input
		? input.startMonth
		: undefined,
): TargetDefinition {
	const legacyType =
		"type" in input &&
		(input.type === "balance_by_date" || input.type === "debt_payoff")
			? input.type
			: null;
	return {
		cadence:
			"cadence" in input ? input.cadence : legacyType ? "custom" : "monthly",
		rolloverBehavior:
			"type" in input
				? legacyTargetBehaviors[input.type]
				: input.rolloverBehavior,
		// Card payoff Targets read the debt from the linked account each month.
		amount: "amount" in input ? input.amount : 0,
		dayOfWeek: "dayOfWeek" in input ? input.dayOfWeek : null,
		dayOfMonth: "dayOfMonth" in input ? (input.dayOfMonth ?? null) : null,
		intervalCount:
			"intervalCount" in input ? (input.intervalCount ?? null) : null,
		intervalUnit: "intervalUnit" in input ? (input.intervalUnit ?? null) : null,
		targetDate: "targetDate" in input ? (input.targetDate ?? null) : null,
		startMonth: startMonth ?? null,
		nextResetDate:
			"cadence" in input &&
			(input.cadence === "yearly" ||
				("intervalCount" in input && input.intervalCount != null))
				? resetAfterDueMonth(monthFromDay(input.targetDate))
				: null,
		legacyType,
		monthlyContribution:
			"type" in input ? (input.monthlyContribution ?? null) : null,
	};
}

export function toTargetSpec({
	cadence,
	rolloverBehavior,
	amount,
	dayOfWeek,
	dayOfMonth,
	intervalCount,
	intervalUnit,
	targetDate,
	startMonth,
	nextResetDate,
	legacyType,
	monthlyContribution,
}: TargetDefinition): TargetSpec {
	return {
		cadence,
		rolloverBehavior,
		amount,
		dayOfWeek,
		dayOfMonth,
		intervalCount,
		intervalUnit,
		targetDate,
		startMonth,
		nextResetDate,
		legacyType,
		monthlyContribution,
		type:
			legacyType ??
			(cadence === "monthly" && rolloverBehavior !== "cc_payoff_by_date"
				? legacyMonthlyTypes[rolloverBehavior]
				: null),
	};
}

/** Whether a Yearly or Custom Target would start after the month it is due. */
export function startsAfterDueMonth(startMonth: Month, targetDate: Day) {
	return startMonth > monthFromDay(targetDate);
}

/** A card payoff Target needs a Credit Card Payment Category on an on-budget card. */
export function canFundCardPayoff(account: {
	type: AccountType;
	onBudget: boolean;
}) {
	return account.onBudget && account.type === "credit_card";
}

/**
 * What `upsert` was given to make a stored Target: the shape each cadence's
 * input schema reads. A Legacy Dated Target came from a `type` input.
 */
function inputFromDefinition(definition: TargetDefinition): unknown {
	if (definition.legacyType !== null)
		return {
			type: definition.legacyType,
			amount: definition.amount,
			targetDate: definition.targetDate,
			monthlyContribution: definition.monthlyContribution,
		};
	return { ...definition, startMonth: definition.startMonth ?? undefined };
}

/**
 * Whether a stored Target is one `TargetService.upsert` accepts: the
 * per-cadence input rules plus the start month never passing the due month.
 * Restoring a backup applies the same rules as the app.
 */
export function isAcceptedTargetDefinition(
	definition: TargetDefinition,
): boolean {
	if (!upsertTargetInput.safeParse(inputFromDefinition(definition)).success)
		return false;
	const { startMonth, targetDate } = definition;
	// Card payoff and Legacy Dated Targets never carry a start month check.
	const checksStart =
		definition.legacyType === null &&
		definition.rolloverBehavior !== "cc_payoff_by_date";
	return !(
		checksStart &&
		startMonth !== null &&
		targetDate !== null &&
		startsAfterDueMonth(startMonth, targetDate)
	);
}
