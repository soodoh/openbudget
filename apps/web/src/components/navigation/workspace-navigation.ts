import {
	Calculator,
	CalendarSync,
	ChartNoAxesCombined,
	ClipboardCheck,
	Landmark,
	LayoutDashboard,
	type LucideIcon,
	Settings,
	Target,
	TrendingUp,
	Wallet,
} from "lucide-react";
import {
	BUDGET_MODES,
	type BudgetMode,
	DASHBOARD_LANDING_TAB_LABELS,
	goalModeRefusal,
} from "@/lib/contracts/common";
import {
	DASHBOARD_LANDING_TAB_ROUTES,
	type DashboardLandingRoutePath,
} from "@/lib/contracts/dashboard";

export interface WorkspaceNavItem {
	readonly label: string;
	readonly to:
		| DashboardLandingRoutePath
		| "/budgets/$budgetId/goals"
		| "/budgets/$budgetId/investments"
		| "/budgets/$budgetId/loans"
		| "/budgets/$budgetId/review"
		| "/budgets/$budgetId/settings";
	readonly icon: LucideIcon;
	readonly section: string;
	/** When set, this entry is shown only in the listed Budget Modes. */
	readonly modes?: readonly BudgetMode[];
}

export const workspaceNavigation: readonly WorkspaceNavItem[] = [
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
		label: "Goals",
		to: "/budgets/$budgetId/goals",
		icon: Target,
		section: "goals",
		modes: BUDGET_MODES.filter((mode) => goalModeRefusal(mode) === null),
	},
	{
		label: "Loan Planner",
		to: "/budgets/$budgetId/loans",
		icon: Landmark,
		section: "loans",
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
];

export function getWorkspaceNavigation(
	mode?: BudgetMode,
): readonly WorkspaceNavItem[] {
	return workspaceNavigation.filter(
		(item) =>
			item.modes === undefined ||
			(mode !== undefined && item.modes.includes(mode)),
	);
}
