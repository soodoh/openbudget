import {
	ChartNoAxesCombined,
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
