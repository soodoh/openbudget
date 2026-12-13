import { Link } from "@tanstack/react-router";
import { AddAccountDialog } from "@/components/navigation/add-account-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
	ACCOUNT_TYPE_LABELS,
	INVESTMENT_VALUATION_MODE_LABELS,
} from "@/lib/contracts/common";
import {
	AMOUNT_MASK,
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { useInvestmentPortfolio } from "@/lib/hooks/use-investments";
import { cn } from "@/lib/utils";
import { AssetAllocationChart } from "./asset-allocation-chart";

interface InvestmentsPortfolioProps {
	budgetId: string;
	currency: string;
	readOnly: boolean;
}

export function InvestmentsPortfolio({
	budgetId,
	currency,
	readOnly,
}: InvestmentsPortfolioProps) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();
	const amountLocked = useAmountEditsLocked(readOnly);
	const {
		data: portfolio,
		isPending,
		isError,
		error,
	} = useInvestmentPortfolio(budgetId);

	if (isPending) {
		return (
			<div role="status" className="space-y-4">
				<span className="sr-only">Loading investments</span>
				<Skeleton className="h-24 w-full" />
				<Skeleton className="h-48 w-full" />
			</div>
		);
	}

	if (isError || !portfolio) {
		return (
			<Alert variant="destructive">
				<AlertDescription>
					{error instanceof Error
						? error.message
						: "Unable to load investments portfolio."}
				</AlertDescription>
			</Alert>
		);
	}

	const displayCurrency = portfolio.budgetCurrency || currency;
	const openAccounts = portfolio.accounts.filter((acc) => !acc.closed);
	const closedAccounts = portfolio.accounts.filter((acc) => acc.closed);
	const gain = portfolio.totalUnrealizedGainLoss;
	const gainPct = portfolio.totalUnrealizedGainLossPercent;

	return (
		<div className="space-y-6" data-testid="investments-portfolio">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold tracking-tight">Investments</h1>
					<p className="text-sm text-muted-foreground">
						Off-budget investment accounts, holdings valuation, and asset
						allocation.
					</p>
				</div>
				{!amountLocked && (
					<AddAccountDialog
						budgetId={budgetId}
						currency={displayCurrency}
						defaultType="inv_brokerage"
						triggerLabel="Add Investment Account"
						triggerVariant="default"
						triggerClassName="w-auto"
					/>
				)}
			</div>

			<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<Card size="sm">
					<CardContent className="space-y-1 pt-3">
						<p className="text-xs text-muted-foreground">Total Portfolio</p>
						<p
							className="font-mono text-lg font-semibold tabular-nums"
							data-testid="portfolio-total-value"
						>
							{formatAmount(portfolio.totalValue, displayCurrency)}
						</p>
						<p className="text-[11px] text-muted-foreground">
							Across {openAccounts.length} open{" "}
							{openAccounts.length === 1 ? "account" : "accounts"}
						</p>
					</CardContent>
				</Card>

				<Card size="sm">
					<CardContent className="space-y-1 pt-3">
						<p className="text-xs text-muted-foreground">Holdings Value</p>
						<p
							className="font-mono text-lg font-semibold tabular-nums"
							data-testid="portfolio-holdings-value"
						>
							{formatAmount(portfolio.totalHoldingsValue, displayCurrency)}
						</p>
						<p className="text-[11px] text-muted-foreground">
							Cost basis:{" "}
							{formatAmount(portfolio.totalCostBasis, displayCurrency)}
						</p>
					</CardContent>
				</Card>

				<Card size="sm">
					<CardContent className="space-y-1 pt-3">
						<p className="text-xs text-muted-foreground">Cash Settlement</p>
						<p
							className="font-mono text-lg font-semibold tabular-nums"
							data-testid="portfolio-cash-settlement"
						>
							{formatAmount(portfolio.totalCashSettlement, displayCurrency)}
						</p>
					</CardContent>
				</Card>

				<Card size="sm">
					<CardContent className="space-y-1 pt-3">
						<p className="text-xs text-muted-foreground">
							Unrealized Gain / Loss
						</p>
						<p
							className={cn(
								"font-mono text-lg font-semibold tabular-nums",
								hideAmounts
									? ""
									: gain > 0
										? "text-emerald-600 dark:text-emerald-400"
										: gain < 0
											? "text-destructive"
											: "",
							)}
							data-testid="portfolio-unrealized-gain"
						>
							{hideAmounts ? (
								AMOUNT_MASK
							) : (
								<>
									{gain > 0 ? "+" : ""}
									{formatAmount(gain, displayCurrency)}
								</>
							)}
						</p>
						<p className="font-mono text-[11px] text-muted-foreground tabular-nums">
							{hideAmounts
								? AMOUNT_MASK
								: gainPct !== null
									? `${gain > 0 && !gainPct.startsWith("-") ? "+" : ""}${gainPct}%`
									: "—"}
						</p>
					</CardContent>
				</Card>
			</div>

			<AssetAllocationChart
				allocation={portfolio.allocation}
				currency={displayCurrency}
				title="Portfolio Asset Allocation"
			/>

			<Card>
				<CardHeader>
					<CardTitle className="text-base">Investment Accounts</CardTitle>
				</CardHeader>
				<CardContent>
					{openAccounts.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							No open investment accounts yet.
						</p>
					) : (
						<div className="overflow-x-auto">
							<table
								className="w-full text-left text-sm"
								aria-label="Open investment accounts"
							>
								<thead className="border-b text-xs text-muted-foreground">
									<tr>
										<th className="py-2 pr-3 font-medium">Account</th>
										<th className="px-3 py-2 font-medium">Subtype</th>
										<th className="px-3 py-2 font-medium">Valuation Mode</th>
										<th className="px-3 py-2 text-right font-medium">
											Holdings
										</th>
										<th className="px-3 py-2 text-right font-medium">
											Unrealized Gain/Loss
										</th>
										<th className="py-2 pl-3 text-right font-medium">
											Balance
										</th>
									</tr>
								</thead>
								<tbody className="divide-y">
									{openAccounts.map((acc) => (
										<tr
											key={acc.id}
											data-testid={`portfolio-account-${acc.id}`}
											className="hover:bg-muted/30"
										>
											<td className="py-2.5 pr-3 font-medium">
												<Link
													to="/budgets/$budgetId/investments/$accountId"
													params={{ budgetId, accountId: acc.id }}
													className="text-primary hover:underline"
												>
													{acc.name}
												</Link>
											</td>
											<td className="px-3 py-2.5 text-xs text-muted-foreground">
												{ACCOUNT_TYPE_LABELS[acc.type]}
											</td>
											<td className="px-3 py-2.5">
												<Badge variant="outline" className="text-[11px]">
													{INVESTMENT_VALUATION_MODE_LABELS[acc.valuationMode]}
												</Badge>
											</td>
											<td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">
												{acc.holdingsCount}
											</td>
											<td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">
												{acc.valuationMode !== "holdings" ||
												acc.holdingsCount === 0 ? (
													<span className="text-muted-foreground">—</span>
												) : hideAmounts ? (
													AMOUNT_MASK
												) : (
													<span
														className={cn(
															"font-medium",
															acc.unrealizedGainLoss > 0
																? "text-emerald-600 dark:text-emerald-400"
																: acc.unrealizedGainLoss < 0
																	? "text-destructive"
																	: "text-muted-foreground",
														)}
													>
														{acc.unrealizedGainLoss > 0 ? "+" : ""}
														{formatAmount(
															acc.unrealizedGainLoss,
															displayCurrency,
														)}
														{acc.unrealizedGainLossPercent !== null
															? ` (${acc.unrealizedGainLoss > 0 && !acc.unrealizedGainLossPercent.startsWith("-") ? "+" : ""}${acc.unrealizedGainLossPercent}%)`
															: ""}
													</span>
												)}
											</td>
											<td className="py-2.5 pl-3 text-right font-mono text-xs font-semibold tabular-nums">
												{formatAmount(acc.workingBalance, displayCurrency)}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}

					{closedAccounts.length > 0 && (
						<div className="mt-6 border-t pt-4">
							<h3 className="mb-2 text-xs font-medium text-muted-foreground">
								Closed Investment Accounts ({closedAccounts.length})
							</h3>
							<ul className="space-y-1 text-sm">
								{closedAccounts.map((acc) => (
									<li
										key={acc.id}
										className="flex items-center justify-between gap-2"
									>
										<Link
											to="/budgets/$budgetId/investments/$accountId"
											params={{ budgetId, accountId: acc.id }}
											className="text-muted-foreground hover:text-foreground hover:underline"
										>
											{acc.name} ({ACCOUNT_TYPE_LABELS[acc.type]})
										</Link>
										<span className="font-mono text-xs text-muted-foreground tabular-nums">
											{formatAmount(acc.workingBalance, displayCurrency)}
										</span>
									</li>
								))}
							</ul>
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
