import {
	Calculator,
	CalendarSync,
	ChartNoAxesCombined,
	ClipboardCheck,
	LayoutDashboard,
	Settings,
	TrendingUp,
	Wallet,
} from "lucide-react";
import { DASHBOARD_LANDING_TAB_LABELS } from "@/lib/contracts/common";
import { DASHBOARD_LANDING_TAB_ROUTES } from "@/lib/contracts/dashboard";

export const workspaceNavigation = [
	{
		label: DASHBOARD_LANDING_TAB_LABELS.dashboard,
		to: DASHBOARD_LANDING_TAB_ROUTES.dashboard,
		icon: LayoutDashboard,
		section: "dashboard",
	},
	{
		label: DASHBOARD_LANDING_TAB_LABELS.budget,
		to: DASHBOARD_LANDING_TAB_ROUTES.budget,
		icon: Calculator,
		section: "budget",
	},
	{
		label: DASHBOARD_LANDING_TAB_LABELS.recurring,
		to: DASHBOARD_LANDING_TAB_ROUTES.recurring,
		icon: CalendarSync,
		section: "recurring",
	},
	{
		label: DASHBOARD_LANDING_TAB_LABELS.reports,
		to: DASHBOARD_LANDING_TAB_ROUTES.reports,
		icon: ChartNoAxesCombined,
		section: "reports",
	},
	{
		label: "Review",
		to: "/budgets/$budgetId/review",
		icon: ClipboardCheck,
		section: "review",
	},
	{
		label: "Investments",
		to: "/budgets/$budgetId/investments",
		icon: TrendingUp,
		section: "investments",
	},
	{
		label: DASHBOARD_LANDING_TAB_LABELS.accounts,
		to: DASHBOARD_LANDING_TAB_ROUTES.accounts,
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
