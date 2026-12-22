import { Link } from "@tanstack/react-router";
import { ArrowLeft, BookOpen, Pencil, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { AccountBalanceHistory } from "@/components/register/account-balance-history";
import { EditAccountDialog } from "@/components/register/edit-account-dialog";
import { TrackingAccountNotes } from "@/components/register/tracking-account-notes";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	ACCOUNT_TYPE_LABELS,
	INVESTMENT_VALUATION_MODE_LABELS,
	INVESTMENT_VALUATION_MODES,
	type InvestmentValuationMode,
} from "@/lib/contracts/common";
import { usesHoldingsValuation } from "@/lib/contracts/investments";
import { formatMinorForInput } from "@/lib/currency";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import {
	useInvestmentAccountDetail,
	useUpdateInvestmentAccountSettings,
} from "@/lib/hooks/use-investments";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { AssetAllocationChart } from "./asset-allocation-chart";
import { HoldingsTable } from "./holdings-table";
import { InvestmentTransactionsTab } from "./investment-transactions-tab";
import {
	LinkedBankConnection,
	useLinkedBankConnection,
} from "./linked-bank-connection";
import { RefreshPrices } from "./refresh-prices";
import { UnrealizedGainLoss } from "./unrealized-gain-loss";

type DetailTab = "holdings" | "transactions" | "balance-history";

interface InvestmentAccountDetailProps {
	budgetId: string;
	accountId: string;
	readOnly: boolean;
}

export function InvestmentAccountDetailView({
	budgetId,
	accountId,
	readOnly,
}: InvestmentAccountDetailProps) {
	const formatAmount = useFormatAmount();
	const amountLocked = useAmountEditsLocked(readOnly);
	const {
		data: detail,
		isPending,
		isError,
		error,
	} = useInvestmentAccountDetail(budgetId, accountId);
	const updateSettings = useUpdateInvestmentAccountSettings(
		budgetId,
		accountId,
	);

	const linked = useLinkedBankConnection(budgetId, accountId);

	const [activeTab, setActiveTab] = useState<DetailTab>("holdings");
	const [editAccountOpen, setEditAccountOpen] = useState(false);
	const [editingCash, setEditingCash] = useState(false);
	const [cashInput, setCashInput] = useState("");
	const [settingsError, setSettingsError] = useState<string | null>(null);

	useEffect(() => {
		if (amountLocked && editingCash) {
			setEditingCash(false);
		}
	}, [amountLocked, editingCash]);

	if (isPending) {
		return (
			<div role="status" className="space-y-4">
				<span className="sr-only">Loading investment account</span>
				<Skeleton className="h-24 w-full" />
				<Skeleton className="h-48 w-full" />
			</div>
		);
	}

	if (isError || !detail) {
		return (
			<div className="space-y-4">
				<Alert variant="destructive">
					<AlertDescription>
						{error instanceof Error
							? error.message
							: "Unable to load investment account."}
					</AlertDescription>
				</Alert>
				<Button
					variant="outline"
					nativeButton={false}
					render={
						<Link to="/budgets/$budgetId/investments" params={{ budgetId }} />
					}
				>
					<ArrowLeft className="size-4" />
					Back to Investments
				</Button>
			</div>
		);
	}

	const { account, budgetCurrency } = detail;
	const isBalanceOnly = !usesHoldingsValuation(detail.valuationMode);
	const cashEditDisabled = amountLocked || account.closed;

	function handleModeSwitch(mode: InvestmentValuationMode) {
		if (readOnly || mode === detail?.valuationMode || updateSettings.isPending)
			return;
		setSettingsError(null);
		updateSettings.mutate(
			{ valuationMode: mode },
			{
				onError: (err) =>
					setSettingsError(
						err instanceof Error
							? err.message
							: "Failed to switch valuation mode",
					),
			},
		);
	}

	function startCashEdit() {
		if (cashEditDisabled || !detail) return;
		setCashInput(
			formatMinorForInput(detail.cashSettlementBalance, detail.budgetCurrency),
		);
		setSettingsError(null);
		setEditingCash(true);
	}

	function handleSaveCash(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (cashEditDisabled || !detail) return;
		const parsed = evaluateMinorExpression(cashInput, detail.budgetCurrency);
		if (parsed === null) {
			setSettingsError("Enter a valid cash settlement balance.");
			return;
		}
		setSettingsError(null);
		updateSettings.mutate(
			{ cashSettlementBalance: parsed },
			{
				onSuccess: () => setEditingCash(false),
				onError: (err) =>
					setSettingsError(
						err instanceof Error
							? err.message
							: "Failed to update cash settlement balance",
					),
			},
		);
	}

	const gain = detail.unrealizedGainLoss;
	const gainPct = detail.unrealizedGainLossPercent;

	return (
		<div className="space-y-6" data-testid="investment-account-detail">
			<div className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="space-y-1">
						<div className="flex items-center gap-2 text-xs text-muted-foreground">
							<Link
								to="/budgets/$budgetId/investments"
								params={{ budgetId }}
								className="inline-flex items-center gap-1 hover:text-foreground"
							>
								<ArrowLeft className="size-3.5" />
								Investments
							</Link>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<h1 className="text-xl font-semibold tracking-tight">
								{account.name}
							</h1>
							<Badge variant="outline">
								{ACCOUNT_TYPE_LABELS[account.type]}
							</Badge>
							<Badge variant="secondary">
								{INVESTMENT_VALUATION_MODE_LABELS[detail.valuationMode]}
							</Badge>
							{account.closed && <Badge variant="destructive">Closed</Badge>}
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<fieldset
							aria-label="Valuation mode"
							className="inline-flex rounded-md border bg-muted/40 p-0.5"
							data-testid="valuation-mode-toggle"
						>
							{INVESTMENT_VALUATION_MODES.map((mode) => {
								const active = detail.valuationMode === mode;
								return (
									<Button
										key={mode}
										type="button"
										size="xs"
										variant={active ? "default" : "ghost"}
										aria-pressed={active}
										disabled={readOnly || updateSettings.isPending}
										onClick={() => handleModeSwitch(mode)}
									>
										{INVESTMENT_VALUATION_MODE_LABELS[mode]}
									</Button>
								);
							})}
						</fieldset>
						<Button
							variant="outline"
							size="sm"
							nativeButton={false}
							render={
								<Link
									to="/budgets/$budgetId/accounts/$accountId"
									params={{ budgetId, accountId }}
								/>
							}
						>
							<BookOpen className="size-3.5" />
							Ledger Register
						</Button>
						{!readOnly && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => setEditAccountOpen(true)}
							>
								<Settings2 className="size-3.5" />
								Edit Account
							</Button>
						)}
					</div>
				</div>

				{linked && (
					<LinkedBankConnection
						budgetId={budgetId}
						link={linked.link}
						connection={linked.connection}
						canSync={linked.canSync && !readOnly && !account.closed}
					/>
				)}

				<RefreshPrices budgetId={budgetId} readOnly={readOnly} />

				{settingsError && (
					<Alert variant="destructive">
						<AlertDescription>{settingsError}</AlertDescription>
					</Alert>
				)}

				{isBalanceOnly && (
					<Alert data-testid="balance-only-notice">
						<AlertDescription>
							This account is in{" "}
							<strong>{INVESTMENT_VALUATION_MODE_LABELS.balance_only}</strong>{" "}
							mode. Its working balance uses the ledger balance (
							{formatAmount(detail.ledgerBalance, budgetCurrency)}). Your{" "}
							{detail.holdings.length}{" "}
							{detail.holdings.length === 1 ? "holding" : "holdings"} and cash
							settlement balance are preserved and will be restored when you
							switch back to{" "}
							<strong>{INVESTMENT_VALUATION_MODE_LABELS.holdings}</strong> mode.
						</AlertDescription>
					</Alert>
				)}

				<div className="grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
					<Card size="sm">
						<CardContent className="space-y-1 pt-3">
							<p className="text-xs text-muted-foreground">Working Balance</p>
							<p
								className="font-mono text-lg font-semibold tabular-nums"
								data-testid="investment-working-balance"
							>
								{formatAmount(account.workingBalance, budgetCurrency)}
							</p>
							<p className="text-[11px] text-muted-foreground">
								{isBalanceOnly ? "From ledger balance" : "Holdings + cash"}
							</p>
						</CardContent>
					</Card>

					<Card size="sm">
						<CardContent className="space-y-1 pt-3">
							<p className="text-xs text-muted-foreground">Holdings Value</p>
							<p
								className="font-mono text-lg font-semibold tabular-nums"
								data-testid="investment-holdings-value"
							>
								{formatAmount(detail.holdingsMarketValue, budgetCurrency)}
							</p>
							<p className="text-[11px] text-muted-foreground">
								Cost basis:{" "}
								{formatAmount(detail.totalCostBasis, budgetCurrency)}
							</p>
						</CardContent>
					</Card>

					<Card size="sm">
						<CardContent className="space-y-1 pt-3">
							<div className="flex items-center justify-between gap-2">
								<p className="text-xs text-muted-foreground">
									Cash Settlement Balance
								</p>
								{!cashEditDisabled && !editingCash && (
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label="Edit cash settlement balance"
										onClick={startCashEdit}
									>
										<Pencil className="size-3" />
									</Button>
								)}
							</div>
							{editingCash ? (
								<form
									onSubmit={handleSaveCash}
									className="flex items-center gap-1.5"
									data-testid="cash-settlement-form"
								>
									<Input
										aria-label="Cash settlement balance"
										value={cashInput}
										onChange={(e) => setCashInput(e.target.value)}
										className="h-7 font-mono text-xs"
										required
									/>
									<Button
										type="submit"
										size="xs"
										disabled={updateSettings.isPending}
									>
										Save
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="xs"
										onClick={() => setEditingCash(false)}
									>
										Cancel
									</Button>
								</form>
							) : (
								<p
									className="font-mono text-lg font-semibold tabular-nums"
									data-testid="cash-settlement-value"
								>
									{formatAmount(detail.cashSettlementBalance, budgetCurrency)}
								</p>
							)}
						</CardContent>
					</Card>

					<Card size="sm">
						<CardContent className="space-y-1 pt-3">
							<p className="text-xs text-muted-foreground">
								Unrealized Gain / Loss
							</p>
							<UnrealizedGainLoss
								gain={gain}
								percent={gainPct}
								currency={budgetCurrency}
								layout="kpi"
								testId="investment-unrealized-gain"
							/>
						</CardContent>
					</Card>
				</div>

				<TrackingAccountNotes
					key={account.id}
					budgetId={budgetId}
					account={account}
					readOnly={readOnly}
				/>
			</div>

			<Tabs
				value={activeTab}
				onValueChange={(value) => setActiveTab(value as DetailTab)}
			>
				<TabsList
					className="h-auto flex-wrap"
					data-testid="investment-account-tabs"
				>
					<TabsTrigger value="holdings">Holdings</TabsTrigger>
					<TabsTrigger value="transactions">
						Investment Transactions
					</TabsTrigger>
					<TabsTrigger value="balance-history">Balance History</TabsTrigger>
				</TabsList>

				<TabsContent value="holdings" className="space-y-6 pt-2">
					<AssetAllocationChart
						allocation={detail.allocation}
						currency={budgetCurrency}
					/>
					<HoldingsTable
						budgetId={budgetId}
						accountId={accountId}
						accountName={account.name}
						budgetCurrency={budgetCurrency}
						holdings={detail.holdings}
						linked={linked !== null}
						closed={account.closed}
						readOnly={readOnly}
					/>
				</TabsContent>

				<TabsContent value="transactions" className="pt-2">
					<InvestmentTransactionsTab
						budgetId={budgetId}
						accountId={accountId}
						budgetCurrency={budgetCurrency}
						holdings={detail.holdings}
						closed={account.closed}
						readOnly={readOnly}
					/>
				</TabsContent>

				<TabsContent value="balance-history" className="pt-2">
					<AccountBalanceHistory
						budgetId={budgetId}
						account={account}
						currency={budgetCurrency}
						readOnly={amountLocked}
					/>
				</TabsContent>
			</Tabs>

			{!readOnly && (
				<EditAccountDialog
					budgetId={budgetId}
					account={account}
					currency={budgetCurrency}
					open={editAccountOpen}
					onOpenChange={setEditAccountOpen}
				/>
			)}
		</div>
	);
}
