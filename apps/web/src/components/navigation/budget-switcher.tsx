import { Link } from "@tanstack/react-router";
import { Check, ChevronsUpDown, LayoutDashboard, Wallet } from "lucide-react";
import { MemberAvatarStack } from "@/components/member-avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { groupBudgets, isSharedBudget } from "@/lib/budget-groups";
import type { BudgetSummary } from "@/lib/contracts/budget";

export function BudgetSwitcher({
	budget,
	budgets,
}: {
	budget: BudgetSummary;
	budgets: readonly BudgetSummary[];
}) {
	const { setOpenMobile } = useSidebar();
	const { personal, shared } = groupBudgets(budgets);
	const sections = [
		{ label: "Personal", items: personal },
		{ label: "Shared", items: shared },
	].filter(({ items }) => items.length > 0);

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<SidebarMenuButton
						size="lg"
						aria-label={`Switch budget: ${budget.name} (${budget.currency})`}
					/>
				}
			>
				<div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
					<Wallet className="size-4" />
				</div>
				<div className="grid min-w-0 flex-1 text-left leading-tight">
					<span className="truncate font-semibold">{budget.name}</span>
					<span className="text-xs text-muted-foreground">
						{budget.currency}
					</span>
				</div>
				<ChevronsUpDown className="ml-auto size-4 group-data-[collapsible=icon]:hidden" />
			</DropdownMenuTrigger>
			<DropdownMenuContent className="min-w-56">
				<DropdownMenuItem
					render={<Link to="/" />}
					onClick={() => setOpenMobile(false)}
				>
					<LayoutDashboard /> All Budgets
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				{sections.map(({ label, items }) => (
					<DropdownMenuGroup key={label}>
						<DropdownMenuLabel>{label}</DropdownMenuLabel>
						{items.map((item) => (
							<DropdownMenuItem
								key={item.id}
								render={
									<Link
										to="/budgets/$budgetId"
										params={{ budgetId: item.id }}
										activeOptions={{ exact: true }}
									/>
								}
								onClick={() => setOpenMobile(false)}
							>
								<span className="flex-1 truncate">{item.name}</span>
								{isSharedBudget(item) && item.members && (
									<MemberAvatarStack members={item.members} />
								)}
								<span className="text-xs text-muted-foreground">
									{item.currency}
								</span>
								{item.id === budget.id && <Check aria-label="Current budget" />}
							</DropdownMenuItem>
						))}
					</DropdownMenuGroup>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
