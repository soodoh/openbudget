import { Link } from "@tanstack/react-router";
import {
	ChevronsUpDown,
	LayoutDashboard,
	LogOut,
	Settings,
} from "lucide-react";

import { BudgetSwitcher } from "@/components/navigation/budget-switcher";
import { SidebarAccounts } from "@/components/navigation/sidebar-accounts";
import { getWorkspaceNavigation } from "@/components/navigation/workspace-navigation";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarRail,
	useSidebar,
} from "@/components/ui/sidebar";
import { authClient } from "@/lib/auth-client";
import type { BudgetSummary } from "@/lib/contracts/budget";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { useReviewQueueSummary } from "@/lib/hooks/use-review-queue";

function getInitials(name: string): string {
	return name
		.split(" ")
		.map((part) => part[0])
		.filter(Boolean)
		.slice(0, 2)
		.join("")
		.toUpperCase();
}

/** The live count of transactions that need review, hidden when there are none. */
function ReviewNavBadge({ budgetId }: { budgetId: string }) {
	const total = useReviewQueueSummary(budgetId).data?.total ?? 0;
	if (total === 0) return null;
	return (
		<SidebarMenuBadge aria-label={`${total} need review`}>
			{total > 99 ? "99+" : total}
		</SidebarMenuBadge>
	);
}

type AppSidebarProps = {
	user: {
		id: string;
		name: string;
		email: string;
		image?: string | undefined;
	};
	budgets: BudgetSummary[];
	budget?: BudgetSummary;
	budgetId?: string;
	accountId?: string;
	section: string;
	accounts: AccountSummary[];
	accountsLoading: boolean;
	accountsError: boolean;
};

export function AppSidebar({
	user,
	budgets,
	budget,
	budgetId,
	accountId,
	section,
	accounts,
	accountsLoading,
	accountsError,
}: AppSidebarProps): React.ReactElement {
	const { setOpenMobile } = useSidebar();

	async function handleSignOut(): Promise<void> {
		await authClient.signOut();
		globalThis.location.href = "/login";
	}

	return (
		<Sidebar collapsible="icon">
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						{budget ? (
							<BudgetSwitcher budget={budget} budgets={budgets} />
						) : (
							<SidebarMenuButton
								size="lg"
								aria-label="OpenBudget home"
								render={<Link to="/" />}
								onClick={() => setOpenMobile(false)}
							>
								<div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
									<span className="text-sm font-bold">OB</span>
								</div>
								<div className="grid flex-1 text-left text-sm leading-tight">
									<span className="truncate font-semibold">OpenBudget</span>
									<span className="truncate text-xs text-muted-foreground">
										Envelope Budgeting
									</span>
								</div>
							</SidebarMenuButton>
						)}
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>

			<SidebarContent>
				<SidebarGroup>
					<SidebarGroupLabel>
						{budgetId ? "Workspace" : "Navigation"}
					</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{budgetId ? (
								getWorkspaceNavigation(budget?.mode).map((item) => (
									<SidebarMenuItem key={item.to}>
										<SidebarMenuButton
											tooltip={item.label}
											isActive={section === item.section}
											render={
												<Link
													to={item.to}
													params={{ budgetId }}
													activeOptions={{
														exact:
															item.section !== "accounts" &&
															item.section !== "investments",
													}}
												/>
											}
											onClick={() => setOpenMobile(false)}
										>
											<item.icon />
											<span>{item.label}</span>
										</SidebarMenuButton>
										{item.section === "review" && (
											<ReviewNavBadge budgetId={budgetId} />
										)}
									</SidebarMenuItem>
								))
							) : (
								<SidebarMenuItem>
									<SidebarMenuButton
										tooltip="Budgets"
										isActive
										render={<Link to="/" activeOptions={{ exact: true }} />}
										onClick={() => setOpenMobile(false)}
									>
										<LayoutDashboard />
										<span>Budgets</span>
									</SidebarMenuButton>
								</SidebarMenuItem>
							)}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
				{budget && (
					<SidebarAccounts
						key={budget.id}
						userId={user.id}
						budget={budget}
						accounts={accounts}
						accountId={accountId}
						loading={accountsLoading}
						error={accountsError}
					/>
				)}
			</SidebarContent>

			<SidebarFooter>
				<SidebarMenu>
					<SidebarMenuItem>
						<DropdownMenu>
							<DropdownMenuTrigger
								render={
									<SidebarMenuButton
										size="lg"
										className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
									/>
								}
							>
								<Avatar size="sm" className="size-8 rounded-lg">
									{user.image && (
										<AvatarImage src={user.image} alt={user.name} />
									)}
									<AvatarFallback className="rounded-lg">
										{getInitials(user.name)}
									</AvatarFallback>
								</Avatar>
								<div className="grid flex-1 text-left text-sm leading-tight">
									<span className="truncate font-semibold">{user.name}</span>
									<span className="truncate text-xs text-muted-foreground">
										{user.email}
									</span>
								</div>
								<ChevronsUpDown className="ml-auto size-4" />
							</DropdownMenuTrigger>
							<DropdownMenuContent
								side="top"
								align="end"
								sideOffset={4}
								className="w-[--anchor-width] min-w-56"
							>
								<DropdownMenuItem
									render={<Link to="/account/personal-access-tokens" />}
									onClick={() => setOpenMobile(false)}
								>
									<Settings />
									Account Settings
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem onClick={handleSignOut}>
									<LogOut />
									Sign out
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarFooter>

			<SidebarRail />
		</Sidebar>
	);
}
