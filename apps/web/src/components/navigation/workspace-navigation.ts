import {
	Calculator,
	CalendarSync,
	ChartNoAxesCombined,
	LayoutDashboard,
	Settings,
	Wallet,
} from "lucide-react";

export const workspaceNavigation = [
	{
		label: "Dashboard",
		to: "/budgets/$budgetId/dashboard",
		icon: LayoutDashboard,
		section: "dashboard",
	},
	{
		label: "Budget",
		to: "/budgets/$budgetId/budget",
		icon: Calculator,
		section: "budget",
	},
	{
		label: "Recurring",
		to: "/budgets/$budgetId/recurring",
		icon: CalendarSync,
		section: "recurring",
	},
	{
		label: "Reports",
		to: "/budgets/$budgetId/reports",
		icon: ChartNoAxesCombined,
		section: "reports",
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
