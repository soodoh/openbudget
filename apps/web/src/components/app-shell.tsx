import { Link, useParams, useRouterState } from "@tanstack/react-router";
import { ChevronRight, Monitor, Moon, Sun } from "lucide-react";
import { HideAmountsToggle } from "@/components/navigation/hide-amounts-toggle";
import { workspaceNavigation } from "@/components/navigation/workspace-navigation";
import { AppSidebar } from "@/components/sidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
	SidebarInset,
	SidebarProvider,
	SidebarTrigger,
} from "@/components/ui/sidebar";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import {
	HideAmountsProvider,
	useHideAmountsPreference,
} from "@/lib/hide-amounts";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useBudgets } from "@/lib/hooks/use-budgets";
import { useTheme } from "@/lib/theme";

type AppShellProps = {
	user: {
		id: string;
		name: string;
		email: string;
		image?: string | undefined;
	};
	initialHideAmounts?: boolean;
	children: React.ReactNode;
};

const themeOrder: Array<"light" | "dark" | "system"> = [
	"light",
	"dark",
	"system",
];
const themeIcons: Record<string, typeof Sun> = {
	light: Sun,
	dark: Moon,
	system: Monitor,
};
const themeLabels: Record<string, string> = {
	light: "Light",
	dark: "Dark",
	system: "System",
};

export function AppShell({
	user,
	initialHideAmounts = false,
	children,
}: AppShellProps): React.ReactElement {
	const { theme, setTheme } = useTheme();
	const { hideAmounts, saving, saveFailed, toggle } =
		useHideAmountsPreference(initialHideAmounts);
	const { budgetId, accountId } = useParams({ strict: false });
	const section = useRouterState({
		select: ({ location }) => location.pathname.split("/")[3] ?? "",
	});
	const { data: budgets = [] } = useBudgets();
	const budget = budgets.find((item) => item.id === budgetId);
	const { data, isPending, isError } = useAccounts(budget?.id ?? "");
	const accounts =
		data?.filter((account) => account.budgetId === budget?.id) ?? [];
	const currentPage = accountId
		? (accounts.find((account) => account.id === accountId)?.name ?? "Account")
		: (workspaceNavigation.find((item) => item.section === section)?.label ??
			"Plan");

	function cycleTheme(): void {
		const currentIndex = themeOrder.indexOf(
			theme as "light" | "dark" | "system",
		);
		const nextIndex = (currentIndex + 1) % themeOrder.length;
		setTheme(themeOrder[nextIndex]);
	}

	const Icon = themeIcons[theme] ?? Monitor;

	return (
		<HideAmountsProvider hideAmounts={hideAmounts}>
			<SidebarProvider>
				<AppSidebar
					user={user}
					budgets={budgets}
					budget={budget}
					budgetId={budgetId}
					accountId={accountId}
					section={section}
					accounts={accounts}
					accountsLoading={isPending}
					accountsError={isError}
				/>
				<SidebarInset className="min-w-0">
					<header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
						<SidebarTrigger className="-ml-1" />
						<Separator orientation="vertical" className="mr-2 !h-4" />
						<nav
							aria-label="Breadcrumb"
							className="flex min-w-0 items-center gap-2 text-sm"
						>
							{budgetId && section ? (
								<Link
									to="/budgets/$budgetId"
									params={{ budgetId }}
									activeOptions={{ exact: true }}
									className="truncate text-muted-foreground hover:text-foreground"
								>
									{budget?.name ?? "Budget"}
								</Link>
							) : (
								<span className="truncate text-muted-foreground">
									{budgetId ? (budget?.name ?? "Budget") : "OpenBudget"}
								</span>
							)}
							<ChevronRight
								aria-hidden="true"
								className="size-4 shrink-0 text-muted-foreground"
							/>
							<span
								aria-current="page"
								className="min-w-0 shrink-0 truncate max-w-[45vw] font-medium"
							>
								{budgetId ? currentPage : "Budgets"}
							</span>
						</nav>
						{budget && <Badge variant="outline">{budget.currency}</Badge>}
						<div className="ml-auto flex shrink-0 items-center gap-1">
							{budgetId && (
								<HideAmountsToggle
									pressed={hideAmounts}
									saving={saving}
									onToggle={() => void toggle()}
								/>
							)}
							<Tooltip>
								<TooltipTrigger
									render={
										<Button
											variant="ghost"
											size="icon"
											onClick={cycleTheme}
											className="size-8"
										/>
									}
								>
									<Icon className="size-4" />
									<span className="sr-only">
										Theme: {themeLabels[theme] ?? "System"}
									</span>
								</TooltipTrigger>
								<TooltipContent>
									Theme: {themeLabels[theme] ?? "System"}
								</TooltipContent>
							</Tooltip>
						</div>
					</header>
					{saveFailed && (
						<p
							role="alert"
							className="border-b px-4 py-2 text-sm text-destructive"
						>
							Could not save Hide Amounts. Amounts are hidden for this visit.
						</p>
					)}
					<div className="flex-1 overflow-auto p-4 md:p-6">{children}</div>
				</SidebarInset>
			</SidebarProvider>
		</HideAmountsProvider>
	);
}
