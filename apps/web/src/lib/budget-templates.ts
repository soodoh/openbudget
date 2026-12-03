import type { BudgetTemplateId } from "./contracts/budget";

export const BUDGET_TEMPLATES: Record<
	BudgetTemplateId,
	readonly { name: string; categories: readonly string[] }[]
> = {
	blank: [],
	standard: [
		{
			name: "Bills",
			categories: ["Rent/Mortgage", "Utilities", "Internet", "Phone"],
		},
		{
			name: "Everyday",
			categories: ["Groceries", "Dining Out", "Transportation", "Household"],
		},
		{
			name: "Savings",
			categories: ["Emergency Fund", "Vacation", "Tech/Home"],
		},
	],
};
