import {
	CalendarSync,
	ChartNoAxesCombined,
	LayoutDashboard,
	type LucideIcon,
	Settings,
	Target,
	Wallet,
} from "lucide-react";
import type { BudgetMode } from "@/lib/contracts/common";

export interface WorkspaceNavItem {
	readonly label: string;
	readonly to:
		| "/budgets/$budgetId"
		| "/budgets/$budgetId/goals"
		| "/budgets/$budgetId/recurring"
		| "/budgets/$budgetId/reflect"
		| "/budgets/$budgetId/accounts"
		| "/budgets/$budgetId/settings";
	readonly icon: LucideIcon;
	readonly section: string;
	/** When set, this entry is shown only in the listed Budget Modes. */
	readonly modes?: readonly BudgetMode[];
}

export const workspaceNavigation: readonly WorkspaceNavItem[] = [
	{
		label: "Plan",
		to: "/budgets/$budgetId",
		icon: LayoutDashboard,
		section: "",
	},
	{
		label: "Goals",
		to: "/budgets/$budgetId/goals",
		icon: Target,
		section: "goals",
		modes: ["forecast"],
	},
	{
		label: "Recurring",
		to: "/budgets/$budgetId/recurring",
		icon: CalendarSync,
		section: "recurring",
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
