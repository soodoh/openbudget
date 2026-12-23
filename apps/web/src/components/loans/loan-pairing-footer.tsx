import { useState } from "react";
import { EditAccountDialog } from "@/components/register/edit-account-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PAIRED_TARGET_LABEL } from "@/lib/contracts/loan-pairing";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { useUpdateAccount } from "@/lib/hooks/use-accounts";
import { useLoanPairingOptions } from "@/lib/hooks/use-loan-pairing";
import type { PlannerLoanAccount } from "./use-planner-loans";

/**
 * A loan's **Paired Category** and its Target, or an offer to pair one. Renders
 * nothing in Forecast Mode.
 */
export function LoanPairingFooter({
	budgetId,
	loan: { account },
	currency,
	readOnly,
}: {
	budgetId: string;
	loan: PlannerLoanAccount;
	currency: string;
	readOnly: boolean;
}) {
	const formatAmount = useFormatAmount();
	const amountLocked = useAmountEditsLocked(readOnly);
	const { available, options, error } = useLoanPairingOptions(
		budgetId,
		account.id,
	);
	const update = useUpdateAccount(budgetId);
	const [editing, setEditing] = useState(false);
	if (!available) return null;

	const paired = options?.paired;
	const target = paired?.plan.target;
	return (
		<Card role="region" aria-label="Paired Category">
			<CardHeader>
				<CardTitle className="text-sm">Paired Category</CardTitle>
			</CardHeader>
			<CardContent className="space-y-3 text-xs">
				{error ? (
					<p role="alert" className="text-destructive">
						Couldn't load this loan's Paired Category.
					</p>
				) : !options ? (
					<p role="status" className="text-muted-foreground">
						Loading Paired Category…
					</p>
				) : paired ? (
					<dl className="grid grid-cols-2 gap-3">
						<div className="space-y-0.5">
							<dt className="text-muted-foreground">Category</dt>
							<dd className="text-sm font-semibold">{paired.name}</dd>
						</div>
						{target && (
							<div className="space-y-0.5">
								<dt className="text-muted-foreground">{PAIRED_TARGET_LABEL}</dt>
								<dd
									data-testid="loan-paired-target"
									className="text-sm font-semibold tabular-nums"
								>
									{formatAmount(target.amount, currency)}
								</dd>
								<dd className="text-muted-foreground">
									Due day {target.dayOfMonth}
								</dd>
							</div>
						)}
					</dl>
				) : (
					<p className="text-muted-foreground">
						Pair this loan with a Category to set money aside for its payment
						each month.
					</p>
				)}
				{readOnly ? (
					<p className="text-muted-foreground">
						Only Owners and Editors can change this.
					</p>
				) : (
					options && (
						<>
							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={amountLocked || update.isPending}
									onClick={() => setEditing(true)}
								>
									{paired ? "Change pairing" : "Pair a Category"}
								</Button>
								{paired && (
									<Button
										type="button"
										size="sm"
										variant="ghost"
										disabled={update.isPending}
										onClick={() =>
											update.mutate({ accountId: account.id, pairing: null })
										}
									>
										Unpair
									</Button>
								)}
							</div>
							{amountLocked && (
								<p className="text-muted-foreground">
									Show amounts to {paired ? "change it" : "pair one"}.
								</p>
							)}
							<EditAccountDialog
								budgetId={budgetId}
								account={account}
								currency={currency}
								open={editing}
								onOpenChange={setEditing}
							/>
						</>
					)
				)}
				{update.error && (
					<p role="alert" className="text-destructive">
						{update.error.message}
					</p>
				)}
			</CardContent>
		</Card>
	);
}
