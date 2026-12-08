import { AlertTriangle, CheckCircle2, Lock } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import {
	useReconcileAccount,
	useReconcilePreview,
} from "@/lib/hooks/use-accounts";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import { getTodayDay } from "./register-constants";
import { SyncedBalanceChip } from "./synced-balance-chip";

interface ReconcileDialogProps {
	budgetId: string;
	account: AccountSummary;
	currency: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onReconciled?: () => void;
}

export function ReconcileDialog({
	budgetId,
	account,
	currency,
	open,
	onOpenChange,
	onReconciled,
}: ReconcileDialogProps) {
	const [statementDate, setStatementDate] = useState(getTodayDay);
	const [statementInput, setStatementInput] = useState("");
	const [createAdjustment, setCreateAdjustment] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const wasOpenRef = useRef(false);

	useEffect(() => {
		const justOpened = open && !wasOpenRef.current;
		wasOpenRef.current = open;
		if (!justOpened) return;

		setStatementDate(getTodayDay());
		setStatementInput(formatMinorForInput(account.clearedBalance, currency));
		setCreateAdjustment(false);
		setError(null);
	}, [open, account.clearedBalance, currency]);

	const parsedBalance = useMemo(() => {
		const trimmed = statementInput.trim();
		if (!trimmed) return null;
		return evaluateMinorExpression(trimmed, currency);
	}, [statementInput, currency]);

	const previewQuery = useReconcilePreview(
		budgetId,
		open && parsedBalance !== null ? account.id : "",
		statementDate,
		parsedBalance ?? 0,
	);

	const reconcile = useReconcileAccount(budgetId);

	const hasValidInputs = Boolean(parsedBalance !== null && statementDate);
	const isPreviewLoading = Boolean(
		open &&
			hasValidInputs &&
			(previewQuery.isLoading || previewQuery.isFetching),
	);
	const isPreviewError = Boolean(
		open && hasValidInputs && previewQuery.isError,
	);
	const preview = previewQuery.data;
	const hasMatchingPreview = Boolean(
		hasValidInputs &&
			!isPreviewLoading &&
			!isPreviewError &&
			preview &&
			preview.accountId === account.id &&
			preview.statementBalance === parsedBalance,
	);

	const clearedBalance =
		hasMatchingPreview && preview ? preview.clearedBalance : null;
	const difference = hasMatchingPreview && preview ? preview.difference : null;
	const unreconciledCount =
		hasMatchingPreview && preview ? preview.unreconciledCount : null;

	const hasDifference = difference !== null && difference !== 0;

	function handleReconcile() {
		if (parsedBalance === null || !statementDate) {
			setError("Enter a valid statement balance and date.");
			return;
		}
		if (!hasMatchingPreview || !preview) {
			setError(
				"Wait for the reconciliation preview to load before confirming.",
			);
			return;
		}
		if (hasDifference && !createAdjustment) {
			setError(
				"Enable balance adjustment creation to reconcile when balances differ.",
			);
			return;
		}
		setError(null);
		reconcile.mutate(
			{
				accountId: account.id,
				date: statementDate,
				statementBalance: parsedBalance,
				createAdjustment: hasDifference ? createAdjustment : false,
			},
			{
				onSuccess: () => {
					onReconciled?.();
					onOpenChange(false);
				},
				onError: (err) => {
					setError(
						err instanceof Error ? err.message : "Failed to reconcile account",
					);
				},
			},
		);
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<Lock className="size-4" />
						Reconcile {account.name}
					</DialogTitle>
					<DialogDescription>
						Compare your cleared register balance against your bank statement
						balance and lock reconciled transactions.
					</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				{isPreviewError && (
					<Alert variant="destructive" data-testid="reconcile-preview-error">
						<AlertDescription>
							{previewQuery.error instanceof Error
								? previewQuery.error.message
								: "Failed to load reconciliation preview. Try again before reconciling."}
						</AlertDescription>
					</Alert>
				)}

				<div className="space-y-4">
					<SyncedBalanceChip
						budgetId={budgetId}
						accountId={account.id}
						currency={currency}
						onUse={(balance) => {
							setStatementInput(formatMinorForInput(balance, currency));
							setCreateAdjustment(false);
							setError(null);
						}}
					/>
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="reconcile-balance">
								Statement Balance ({currency})
							</Label>
							<Input
								id="reconcile-balance"
								type="text"
								inputMode="decimal"
								value={statementInput}
								onChange={(e) => {
									setStatementInput(e.target.value);
									setCreateAdjustment(false);
									setError(null);
								}}
								placeholder="0.00"
								className="font-mono text-right"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="reconcile-date">Statement Date</Label>
							<Input
								id="reconcile-date"
								type="date"
								value={statementDate}
								onChange={(e) => {
									setStatementDate(e.target.value);
									setCreateAdjustment(false);
									setError(null);
								}}
							/>
						</div>
					</div>

					<div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground">Cleared Balance</span>
							<span
								className="font-mono font-medium"
								data-testid="reconcile-cleared"
							>
								{isPreviewLoading
									? "Loading..."
									: clearedBalance !== null
										? formatCurrency(clearedBalance, currency)
										: "—"}
							</span>
						</div>
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground">Statement Balance</span>
							<span
								className="font-mono font-medium"
								data-testid="reconcile-statement"
							>
								{parsedBalance !== null
									? formatCurrency(parsedBalance, currency)
									: "—"}
							</span>
						</div>
						<div className="border-t pt-2">
							<div className="flex items-center justify-between font-semibold">
								<span>Difference</span>
								<span
									data-testid="reconcile-difference"
									className={cn(
										"font-mono",
										difference === null
											? "text-muted-foreground"
											: difference === 0
												? "text-emerald-600 dark:text-emerald-400"
												: "text-amber-600 dark:text-amber-400",
									)}
								>
									{isPreviewLoading
										? "Loading..."
										: difference !== null
											? formatCurrency(difference, currency)
											: "—"}
								</span>
							</div>
						</div>
						<p
							className="text-xs text-muted-foreground"
							data-testid="reconcile-lock-count"
						>
							{isPreviewLoading
								? `Calculating cleared transactions through ${statementDate}...`
								: isPreviewError
									? "Unable to determine cleared transactions to lock."
									: unreconciledCount !== null
										? `${unreconciledCount} cleared transaction${unreconciledCount === 1 ? "" : "s"} through ${statementDate} will be locked as reconciled.`
										: "Enter a valid statement balance and date to preview transactions to lock."}
						</p>
					</div>

					{hasMatchingPreview && difference === 0 && (
						<div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
							<CheckCircle2 className="size-4 shrink-0" />
							<span>
								Your cleared balance matches the statement balance. Ready to
								reconcile!
							</span>
						</div>
					)}

					{hasMatchingPreview &&
						hasDifference &&
						difference !== null &&
						unreconciledCount !== null && (
							<div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
								<div className="flex items-start gap-2 text-amber-800 dark:text-amber-200">
									<AlertTriangle className="mt-0.5 size-4 shrink-0" />
									<span>
										Cleared balance differs from your statement by{" "}
										<strong className="font-mono">
											{formatCurrency(difference, currency)}
										</strong>
										. You can create a manual balance adjustment transaction to
										bring the account in sync.
									</span>
								</div>
								<label className="flex cursor-pointer items-start gap-2 pt-1 text-foreground">
									<input
										type="checkbox"
										checked={createAdjustment}
										onChange={(e) => setCreateAdjustment(e.target.checked)}
										aria-label="Create balance adjustment and reconcile"
										className="mt-0.5 size-4 rounded border-input accent-primary"
									/>
									<span>
										Create a reconciled adjustment transaction of{" "}
										<strong className="font-mono">
											{formatCurrency(difference, currency)}
										</strong>{" "}
										dated {statementDate} and lock {unreconciledCount} cleared
										transaction{unreconciledCount === 1 ? "" : "s"}.
									</span>
								</label>
							</div>
						)}
				</div>

				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={() => onOpenChange(false)}
					>
						Cancel
					</Button>
					<Button
						type="button"
						disabled={
							!hasMatchingPreview ||
							reconcile.isPending ||
							(hasDifference && !createAdjustment)
						}
						onClick={handleReconcile}
					>
						{reconcile.isPending
							? "Reconciling..."
							: hasDifference
								? "Create Adjustment & Reconcile"
								: "Reconcile Now"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
