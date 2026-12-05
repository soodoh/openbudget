import type { TargetDefinition, TargetSpec } from "../contracts/budget";
import type { TargetType } from "../contracts/common";
import type { UpsertTargetInput } from "../contracts/planning";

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
		intervalCount: null,
		intervalUnit: null,
		targetDate: "targetDate" in input ? (input.targetDate ?? null) : null,
		nextResetDate: null,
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
