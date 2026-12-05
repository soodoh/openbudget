import type { BudgetTemplateId } from "./contracts/budget";
import type {
	BudgetMode,
	CategoryGroupKind,
	TagColor,
} from "./contracts/common";

export interface StarterTagDefinition {
	readonly name: string;
	readonly color: TagColor;
}

export const STARTER_TAGS: readonly StarterTagDefinition[] = [
	{ name: "Tax", color: "purple" },
	{ name: "Reimburse", color: "blue" },
	{ name: "Business", color: "teal" },
	{ name: "Needs Follow-Up", color: "orange" },
];

export interface BudgetTemplateGroup {
	readonly name: string;
	readonly kind: CategoryGroupKind;
	readonly categories: readonly string[];
}

export const DEFAULT_FORECAST_INCOME_GROUP: BudgetTemplateGroup = {
	name: "Income",
	kind: "income",
	categories: ["Paycheck", "Interest & Dividends", "Other Income"],
};

export const BUDGET_TEMPLATES_BY_MODE: Record<
	BudgetMode,
	Record<BudgetTemplateId, readonly BudgetTemplateGroup[]>
> = {
	zero_based: {
		blank: [],
		standard: [
			{
				name: "Bills",
				kind: "expense",
				categories: ["Rent/Mortgage", "Utilities", "Internet", "Phone"],
			},
			{
				name: "Everyday",
				kind: "expense",
				categories: ["Groceries", "Dining Out", "Transportation", "Household"],
			},
			{
				name: "Savings",
				kind: "expense",
				categories: ["Emergency Fund", "Vacation", "Tech/Home"],
			},
		],
	},
	forecast: {
		blank: [],
		standard: [
			DEFAULT_FORECAST_INCOME_GROUP,
			{
				name: "Bills & Housing",
				kind: "expense",
				categories: ["Rent/Mortgage", "Utilities", "Internet", "Phone"],
			},
			{
				name: "Everyday Spending",
				kind: "expense",
				categories: ["Groceries", "Dining Out", "Transportation", "Household"],
			},
			{
				name: "Non-Monthly & Sinking Funds",
				kind: "expense",
				categories: ["Emergency Fund", "Vacation", "Tech/Home"],
			},
		],
	},
};

export function getBudgetTemplate(
	mode: BudgetMode,
	template: BudgetTemplateId,
): readonly BudgetTemplateGroup[] {
	return BUDGET_TEMPLATES_BY_MODE[mode][template];
}
