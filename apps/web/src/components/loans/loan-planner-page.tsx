import { ArrowLeft, CreditCard, Landmark, Plus, Swords } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { LoanAccountDialog } from "@/components/loans/loan-account-dialog";
import {
	type SelectedDebtItem,
	SingleLoanCanvas,
} from "@/components/loans/single-loan-canvas";
import { StrategyArenaCanvas } from "@/components/loans/strategy-arena-canvas";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
	ACCOUNT_TYPE_LABELS,
	BUDGET_MODE_LABELS,
} from "@/lib/contracts/common";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { useLoanPlannerOverview } from "@/lib/hooks/use-loans";
import { formatAprPercent } from "@/lib/planning/loan-planner";
import { cn } from "@/lib/utils";

const STRATEGY_ARENA_ID = "__strategy_arena__";

export function LoanPlannerPage({
	budgetId,
	readOnly = false,
	initialAccountId,
	extraRailSections,
}: {
	budgetId: string;
	readOnly?: boolean;
	initialAccountId?: string;
	/** Extensible rail slot for Forecast Mode Goals (hidden in Zero-Based Mode per ADR-0005). */
	extraRailSections?: React.ReactNode;
}) {
	const {
		data: overview,
		isPending,
		isError,
		error,
	} = useLoanPlannerOverview(budgetId);
	const formatAmount = useFormatAmount();
	const amountLocked = useAmountEditsLocked(readOnly);

	const [selectedId, setSelectedId] = useState<string>(
		initialAccountId || STRATEGY_ARENA_ID,
	);
	const [mobileDetailOpen, setMobileDetailOpen] = useState<boolean>(
		Boolean(initialAccountId),
	);
	const [addLoanOpen, setAddLoanOpen] = useState(false);

	useEffect(() => {
		if (initialAccountId) {
			setSelectedId(initialAccountId);
			setMobileDetailOpen(true);
		}
	}, [initialAccountId]);

	const carryingOrConfiguredCards = useMemo(() => {
		if (!overview) return [];
		return overview.creditCards.filter(
			(card) =>
				card.isCarryingBalance ||
				card.aprBasisPoints !== null ||
				card.minimumPayment !== null ||
				card.accountId === selectedId,
		);
	}, [overview, selectedId]);

	const selectedDebtItem = useMemo((): SelectedDebtItem | null => {
		if (!overview || selectedId === STRATEGY_ARENA_ID) return null;
		const loan = overview.loans.find((l) => l.accountId === selectedId);
		if (loan) return { kind: "loan", loan };
		const card = overview.creditCards.find((c) => c.accountId === selectedId);
		if (card) return { kind: "credit_card", card };
		return null;
	}, [overview, selectedId]);

	const totalTrackedDebtMinor = useMemo(() => {
		if (!overview) return 0;
		const loanSum = overview.loans.reduce(
			(sum, l) => sum + l.principalBalance,
			0,
		);
		const cardSum = carryingOrConfiguredCards.reduce(
			(sum, c) => sum + c.principalBalance,
			0,
		);
		return loanSum + cardSum;
	}, [overview, carryingOrConfiguredCards]);

	function handleSelectRailItem(id: string) {
		setSelectedId(id);
		setMobileDetailOpen(true);
	}

	if (isPending) {
		return (
			<div className="space-y-4 p-4" role="status">
				<span className="sr-only">Loading Loan Planner</span>
				<Skeleton className="h-16 w-full" />
				<div className="grid gap-6 lg:grid-cols-12">
					<Skeleton className="h-96 w-full lg:col-span-4" />
					<Skeleton className="h-96 w-full lg:col-span-8" />
				</div>
			</div>
		);
	}

	if (isError || !overview) {
		return (
			<div className="p-4">
				<Alert variant="destructive">
					<AlertDescription>
						{error instanceof Error
							? error.message
							: "Unable to load Loan Planner."}
					</AlertDescription>
				</Alert>
			</div>
		);
	}

	const isArenaActive = selectedDebtItem === null;

	return (
		<div className="space-y-4 p-4" data-testid="loan-planner-page">
			{/* Top Workspace Summary Strip */}
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-5 py-4 shadow-xs">
				<div className="space-y-0.5">
					<div className="flex flex-wrap items-center gap-2">
						<Landmark className="size-5 text-primary" />
						<h1 className="text-lg font-semibold tracking-tight">
							Loan Planner
						</h1>
						<Badge variant="outline">
							{BUDGET_MODE_LABELS[overview.budgetMode]}
						</Badge>
					</div>
					<p className="text-xs text-muted-foreground">
						Total tracked debt principal:{" "}
						<span className="font-mono font-semibold text-foreground">
							{formatAmount(totalTrackedDebtMinor, overview.currency)}
						</span>{" "}
						across {overview.loans.length} Loan Account
						{overview.loans.length === 1 ? "" : "s"}
						{carryingOrConfiguredCards.length > 0
							? ` and ${carryingOrConfiguredCards.length} Credit Card${carryingOrConfiguredCards.length === 1 ? "" : "s"}`
							: ""}
					</p>
				</div>

				{!readOnly && (
					<Button
						type="button"
						size="sm"
						disabled={amountLocked}
						onClick={() => setAddLoanOpen(true)}
					>
						<Plus className="size-4" />
						Add Loan Account
					</Button>
				)}
			</div>

			{/* Variant C Master-Detail Grid (Desktop) -> List-to-Detail Drill-In (Mobile) */}
			<div className="grid gap-6 lg:grid-cols-12">
				{/* Left Master Planner Rail */}
				<aside
					data-testid="planner-rail"
					className={cn(
						"space-y-4 lg:col-span-4",
						mobileDetailOpen ? "hidden lg:block" : "block",
					)}
				>
					<div className="space-y-4 rounded-xl border bg-card p-3.5 shadow-xs">
						{/* Pinned Multi-Debt Strategy Arena */}
						<div className="space-y-1.5">
							<p className="px-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
								Multi-Debt Simulator
							</p>
							<button
								type="button"
								onClick={() => handleSelectRailItem(STRATEGY_ARENA_ID)}
								className={cn(
									"flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors",
									isArenaActive
										? "border-primary bg-primary/10"
										: "border-transparent hover:bg-muted/60",
								)}
							>
								<div className="mt-0.5 rounded-md bg-primary/15 p-1.5 text-primary">
									<Swords className="size-4" />
								</div>
								<div className="min-w-0 flex-1">
									<p className="text-sm font-semibold">
										Multi-Debt Strategy Arena
									</p>
									<p className="text-xs text-muted-foreground">
										Avalanche vs. Snowball · Time Machine
									</p>
								</div>
							</button>
						</div>

						{/* Off-Budget Loan Accounts */}
						<div className="space-y-1.5">
							<div className="flex items-center justify-between px-2">
								<p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
									Loan Accounts ({overview.loans.length})
								</p>
							</div>

							{overview.loans.length === 0 ? (
								<p className="px-2 py-2 text-xs text-muted-foreground">
									No Loan Accounts yet.
								</p>
							) : (
								<div className="space-y-1">
									{overview.loans.map((loan) => {
										const active = selectedId === loan.accountId;
										return (
											<button
												key={loan.accountId}
												type="button"
												onClick={() => handleSelectRailItem(loan.accountId)}
												className={cn(
													"flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors",
													active
														? "border-primary bg-primary/10"
														: "border-transparent hover:bg-muted/60",
												)}
											>
												<div className="min-w-0 flex-1">
													<p className="truncate text-sm font-medium">
														{loan.name}
													</p>
													<p className="text-[11px] text-muted-foreground">
														{ACCOUNT_TYPE_LABELS[loan.type]} ·{" "}
														{formatAprPercent(loan.profile.aprBasisPoints)} APR
													</p>
												</div>
												<div className="shrink-0 text-right">
													<p className="font-mono text-sm font-semibold">
														{formatAmount(
															loan.principalBalance,
															overview.currency,
														)}
													</p>
													<p className="font-mono text-[11px] text-muted-foreground">
														{formatAmount(
															loan.profile.minimumPayment,
															overview.currency,
														)}
														/mo
													</p>
												</div>
											</button>
										);
									})}
								</div>
							)}
						</div>

						{/* Carrying-Balance Credit Cards */}
						{carryingOrConfiguredCards.length > 0 && (
							<div className="space-y-1.5 border-t pt-3">
								<p className="px-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
									Credit Cards ({carryingOrConfiguredCards.length})
								</p>
								<div className="space-y-1">
									{carryingOrConfiguredCards.map((card) => {
										const active = selectedId === card.accountId;
										return (
											<button
												key={card.accountId}
												type="button"
												onClick={() => handleSelectRailItem(card.accountId)}
												className={cn(
													"flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors",
													active
														? "border-primary bg-primary/10"
														: "border-transparent hover:bg-muted/60",
												)}
											>
												<div className="min-w-0 flex-1">
													<p className="inline-flex items-center gap-1.5 truncate text-sm font-medium">
														<CreditCard className="size-3.5 text-muted-foreground" />
														<span className="truncate">{card.name}</span>
													</p>
													<p className="text-[11px] text-muted-foreground">
														{card.aprBasisPoints !== null
															? `${formatAprPercent(card.aprBasisPoints)} APR`
															: "Needs APR & minimum"}
													</p>
												</div>
												<div className="shrink-0 text-right">
													<p className="font-mono text-sm font-semibold">
														{formatAmount(
															card.principalBalance,
															overview.currency,
														)}
													</p>
													{card.minimumPayment !== null && (
														<p className="font-mono text-[11px] text-muted-foreground">
															{formatAmount(
																card.minimumPayment,
																overview.currency,
															)}
															/mo
														</p>
													)}
												</div>
											</button>
										);
									})}
								</div>
							</div>
						)}

						{/* Extensible Forecast Mode Goals slot (hidden in Zero-Based Mode per ADR-0005) */}
						{overview.budgetMode === "forecast" ? extraRailSections : null}
					</div>
				</aside>

				{/* Right Focused Detail Canvas */}
				<section
					data-testid="planner-detail-canvas"
					className={cn(
						"space-y-3 lg:col-span-8",
						mobileDetailOpen ? "block" : "hidden lg:block",
					)}
				>
					{mobileDetailOpen && (
						<div className="lg:hidden">
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setMobileDetailOpen(false)}
							>
								<ArrowLeft className="size-4" />
								Back to Loans list
							</Button>
						</div>
					)}

					{selectedDebtItem ? (
						<SingleLoanCanvas
							key={
								selectedDebtItem.kind === "loan"
									? selectedDebtItem.loan.accountId
									: selectedDebtItem.card.accountId
							}
							budgetId={budgetId}
							budgetMode={overview.budgetMode}
							currency={overview.currency}
							currentMonth={overview.currentMonth}
							item={selectedDebtItem}
							expenseGroups={overview.expenseGroups}
							readOnly={readOnly}
						/>
					) : (
						<StrategyArenaCanvas
							loans={overview.loans}
							creditCards={overview.creditCards}
							currency={overview.currency}
							currentMonth={overview.currentMonth}
							onSelectAccount={handleSelectRailItem}
							onOpenAddLoan={() => setAddLoanOpen(true)}
							canCreateLoan={!readOnly && !amountLocked}
						/>
					)}
				</section>
			</div>

			{!readOnly && (
				<LoanAccountDialog
					budgetId={budgetId}
					budgetMode={overview.budgetMode}
					currency={overview.currency}
					expenseGroups={overview.expenseGroups}
					open={addLoanOpen}
					onOpenChange={setAddLoanOpen}
					onSaved={(created) => handleSelectRailItem(created.accountId)}
				/>
			)}
		</div>
	);
}
