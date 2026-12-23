import type { GridCategory, GridData } from "@/lib/contracts/budget";
import type { BudgetMode } from "@/lib/contracts/common";
import {
	type UpsertTargetInput,
	upsertTargetInput,
} from "@/lib/contracts/planning";
import {
	targetDefinitionFromInput,
	toTargetSpec,
} from "@/lib/planning/target-definition";

function category(
	id: string,
	name: string,
	target: UpsertTargetInput | null = null,
	overrides: Partial<GridCategory> = {},
): Partial<GridCategory> {
	return {
		id,
		name,
		isHidden: false,
		linkedAccountId: null,
		available: 0,
		plan: {
			target:
				target &&
				toTargetSpec(
					targetDefinitionFromInput(upsertTargetInput.parse(target)),
				),
		} as GridCategory["plan"],
		...overrides,
	};
}

/**
 * The `GET` responses pairing a loan reads, by URL without its query: a
 * Budget of `mode` and a grid with one Category for each case of the dialogs.
 * Only `car-payment`'s Target amount varies.
 */
export function pairingResponses(
	budgetId: string,
	{
		mode = "zero_based",
		carTarget = 45_000,
	}: { mode?: BudgetMode; carTarget?: number } = {},
): Record<string, unknown> {
	const monthly = {
		cadence: "monthly",
		rolloverBehavior: "set_aside",
		dayOfMonth: 15,
	} as const;
	const groups = [
		{
			id: "debt",
			name: "Debt",
			kind: "expense",
			isHidden: false,
			categories: [
				category("car-payment", "Car Payment", {
					...monthly,
					amount: carTarget,
				}),
				category("insurance", "Insurance", {
					cadence: "yearly",
					rolloverBehavior: "set_aside",
					amount: 90_000,
					targetDate: "2027-06-01",
				}),
				category("van-payment", "Van Payment"),
				category("old", "Old", null, { isHidden: true }),
			],
		},
		{
			id: "cards",
			name: "Credit Card Payments",
			kind: "cc_payment",
			isHidden: false,
			categories: [category("visa", "Visa", null, { linkedAccountId: "visa" })],
		},
	];
	return {
		"/api/budgets": [
			{
				id: budgetId,
				name: "Household",
				currency: "USD",
				mode,
				timezone: "UTC",
				role: "owner",
			},
		],
		[`/api/budgets/${budgetId}/grid`]: { groups } as unknown as GridData,
	};
}
