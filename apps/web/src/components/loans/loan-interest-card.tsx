import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SYNC_MODE_LABELS, type SyncMode } from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useUpdateAccount } from "@/lib/hooks/use-accounts";
import { useBankAccountLinks } from "@/lib/hooks/use-bank-sync";
import { monthlyInterest } from "@/lib/planning/loan-interest";
import { hasTerms, type PlannerLoanAccount } from "./use-planner-loans";

const MANUAL_DEFAULT =
	"On by default for a manual loan, because nothing else records the lender's interest. When on, each due day adds interest, escrow and fees.";

/** Why a linked loan starts with auto-interest off, by **Sync Mode**. */
const LINKED_DEFAULTS: Record<SyncMode, string> = {
	balance_only:
		"Off by default: the bank's balance already includes the lender's interest, so posting it too could count it twice.",
	transactions_and_balance:
		"Off by default: the Bank Connection can import the lender's own interest charges, so posting it too would count them twice.",
};

/** This month's interest and escrow, and whether OpenBudget posts them. */
export function LoanInterestCard({
	budgetId,
	loan,
	currency,
	readOnly,
}: {
	budgetId: string;
	loan: PlannerLoanAccount;
	currency: string;
	readOnly: boolean;
}) {
	const formatAmount = useFormatAmount();
	const links = useBankAccountLinks(budgetId);
	const link = links.data?.find(
		({ accountId }) => accountId === loan.account.id,
	);
	const update = useUpdateAccount(budgetId);
	const enabled = update.isPending
		? update.variables.autoInterestEnabled === true
		: loan.account.autoInterestEnabled === true;

	const owes = loan.debtBalance > 0;
	const estimates = [
		[
			"loan-estimated-interest",
			"Estimated interest this month",
			owes ? monthlyInterest(loan.debtBalance, loan.terms.aprBasisPoints) : 0,
		],
		[
			"loan-estimated-escrow",
			"Escrow and fees",
			owes ? loan.terms.monthlyEscrowFees : 0,
		],
	] as const;

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-sm">Interest and Escrow</CardTitle>
			</CardHeader>
			<CardContent className="space-y-3 text-xs">
				{hasTerms(loan) || !owes ? (
					<dl className="grid grid-cols-2 gap-3">
						{estimates.map(([testId, label, amount]) => (
							<div key={testId} className="space-y-0.5">
								<dt className="text-muted-foreground">{label}</dt>
								<dd
									data-testid={testId}
									className="text-sm font-semibold tabular-nums"
								>
									{formatAmount(amount, currency)}
								</dd>
							</div>
						))}
					</dl>
				) : (
					<p className="text-muted-foreground">
						Add loan terms to estimate this month's interest.
					</p>
				)}

				{links.data ? (
					<div className="space-y-0.5">
						<p className="font-medium">
							{link
								? `Linked · ${SYNC_MODE_LABELS[link.syncMode]}`
								: "Manual loan"}
						</p>
						<p className="text-muted-foreground">
							{link ? LINKED_DEFAULTS[link.syncMode] : MANUAL_DEFAULT}
						</p>
					</div>
				) : links.error ? (
					<p role="alert" className="text-destructive">
						Couldn't check how this loan is synced.
					</p>
				) : (
					<p className="text-muted-foreground">
						Checking how this loan is synced…
					</p>
				)}

				<div className="flex items-center justify-between gap-3 border-t pt-3">
					<label className="flex items-center gap-2 font-medium">
						<input
							type="checkbox"
							role="switch"
							className="size-4 accent-primary"
							checked={enabled}
							aria-checked={enabled}
							disabled={readOnly || update.isPending}
							onChange={(event) =>
								update.mutate({
									accountId: loan.account.id,
									autoInterestEnabled: event.target.checked,
								})
							}
						/>
						Post interest automatically
					</label>
					<span aria-hidden="true" className="font-semibold">
						{enabled ? "ON" : "OFF"}
					</span>
				</div>
				{readOnly && (
					<p className="text-muted-foreground">
						Only Owners and Editors can change this.
					</p>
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
