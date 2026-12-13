import {
	CalendarSync,
	ChartNoAxesCombined,
	Landmark,
	LayoutDashboard,
	Settings,
	Wallet,
} from "lucide-react";

export const workspaceNavigation = [
	{
		label: "Plan",
		to: "/budgets/$budgetId",
		icon: LayoutDashboard,
		section: "",
	},
	{
		label: "Recurring",
		to: "/budgets/$budgetId/recurring",
		icon: CalendarSync,
		section: "recurring",
	},
	{
		label: "Loan Planner",
		to: "/budgets/$budgetId/loans",
		icon: Landmark,
		section: "loans",
	},
	{
		label: "Reflect",
		to: "/budgets/$budgetId/reflect",
		icon: ChartNoAxesCombined,
		section: "reflect",
	},
	{
		label: "All Accounts",
		to: "/budgets/$budgetId/accounts",
		icon: Wallet,
		section: "accounts",
	},
	{
		label: "Settings",
		to: "/budgets/$budgetId/settings",
		icon: Settings,
		section: "settings",
	},
] as const;
