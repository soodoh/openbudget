import { useState } from "react";
import { EditAccountDialog } from "@/components/register/edit-account-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ACCOUNT_TYPE_LABELS, type Month } from "@/lib/contracts/common";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import {
	amortizeLoan,
	type LoanAmortization,
} from "@/lib/planning/loan-planner";
import { formatApr } from "./format-apr";
import { LoanInterestCard } from "./loan-interest-card";
import { LoanPairingFooter } from "./loan-pairing-footer";
import { LoanWhatIf } from "./loan-what-if";
import { payoffDateLabel } from "./payoff-date-label";
import { hasTerms, type PlannerLoan } from "./use-planner-loans";

/**
 * One debt at its current terms: payoff, What-If plans with their
 * **Amortization Schedule** and, for a **Loan Account**, interest, escrow and
 * its **Paired Category**. Give it the account ID as its `key`, so switching
 * debts starts it over.
 */
export function LoanDetail({
	budgetId,
	loan,
	currentMonth,
	currency,
	readOnly,
}: {
	budgetId: string;
	loan: PlannerLoan;
	/** The first payment lands in the month after this one. */
	currentMonth: Month;
	currency: string;
	readOnly: boolean;
}) {
	const formatAmount = useFormatAmount();
	const { account, debtBalance } = loan;
	const isCard = loan.kind === "card";
	const debtName = isCard ? "card balance" : "loan";
	// A card has no escrow or fees.
	const terms =
		loan.kind === "loan"
			? loan.terms
			: loan.terms && { ...loan.terms, monthlyEscrowFees: 0 };
	const debt = terms && { id: account.id, debtBalance, ...terms };
	const payoff =
		debt && debtBalance > 0 && debt.minimumPayment > 0
			? amortizeLoan(debt, currentMonth)
			: null;

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader>
					<div className="flex flex-wrap items-start justify-between gap-2">
						<div>
							<CardTitle>
								<h2 className="text-lg font-semibold">{account.name}</h2>
							</CardTitle>
							<p className="text-xs text-muted-foreground">
								{ACCOUNT_TYPE_LABELS[account.type]}
								{terms &&
									hasTerms(loan) &&
									` · ${formatApr(terms.aprBasisPoints)} APR`}
								{loan.kind === "loan" &&
									hasTerms(loan) &&
									` · Due day ${loan.terms.paymentDueDay}`}
							</p>
						</div>
						<div className="text-right">
							<div className="text-lg font-semibold tabular-nums">
								{formatAmount(debtBalance, currency)}
							</div>
							<p className="text-[11px] text-muted-foreground">
								{isCard ? "Carrying balance" : "Balance owed"}
							</p>
						</div>
					</div>
				</CardHeader>
				<CardContent className="space-y-3 text-xs">
					{debtBalance === 0 ? (
						<p className="text-sm font-medium">
							Paid off. Nothing is owed on this loan.
						</p>
					) : terms && payoff ? (
						<PayoffSummary
							payoff={payoff}
							minimumPayment={terms.minimumPayment}
							monthlyEscrowFees={terms.monthlyEscrowFees}
							debtName={debtName}
							currency={currency}
						/>
					) : (
						<MissingTerms
							budgetId={budgetId}
							loan={loan}
							currency={currency}
							readOnly={readOnly}
						/>
					)}
				</CardContent>
			</Card>

			{debt && payoff && (
				<LoanWhatIf
					loanName={account.name}
					debt={debt}
					debtName={debtName}
					baseline={payoff}
					currentMonth={currentMonth}
					currency={currency}
					showEscrow={!isCard}
				/>
			)}

			{loan.kind === "loan" && (
				<>
					<LoanInterestCard
						budgetId={budgetId}
						loan={loan}
						currency={currency}
						readOnly={readOnly}
					/>
					<LoanPairingFooter
						budgetId={budgetId}
						loan={loan}
						currency={currency}
						readOnly={readOnly}
					/>
				</>
			)}
		</div>
	);
}

function PayoffSummary({
	payoff,
	minimumPayment,
	monthlyEscrowFees,
	debtName,
	currency,
}: {
	payoff: LoanAmortization;
	minimumPayment: number;
	monthlyEscrowFees: number;
	debtName: string;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const costs =
		monthlyEscrowFees > 0 ? "interest, escrow and fees" : "interest";
	return (
		<>
			<dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
				<div className="space-y-0.5">
					<dt className="text-muted-foreground">Payoff date</dt>
					<dd
						data-testid="loan-payoff-date"
						className="text-base font-semibold"
					>
						{payoffDateLabel(payoff)}
					</dd>
				</div>
				<div className="space-y-0.5">
					<dt className="text-muted-foreground">Total interest</dt>
					<dd
						data-testid="loan-total-interest"
						className="text-base font-semibold tabular-nums"
					>
						{payoff.totalInterest === null
							? "—"
							: formatAmount(payoff.totalInterest, currency)}
					</dd>
				</div>
				<div className="space-y-0.5">
					<dt className="text-muted-foreground">Monthly payment</dt>
					<dd
						data-testid="loan-monthly-payment"
						className="text-base font-semibold tabular-nums"
					>
						{formatAmount(minimumPayment, currency)}
					</dd>
					{monthlyEscrowFees > 0 && (
						<dd className="text-muted-foreground">
							Includes {formatAmount(monthlyEscrowFees, currency)} escrow and
							fees
						</dd>
					)}
				</div>
			</dl>
			{payoff.payoffMonths === null && (
				<p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2">
					{payoff.negativeAmortization
						? `The ${formatAmount(minimumPayment, currency)} payment never covers more than the ${costs}, so this ${debtName} is never paid off.`
						: `At ${formatAmount(minimumPayment, currency)} a month, this ${debtName} isn't paid off within 50 years.`}
				</p>
			)}
		</>
	);
}

function MissingTerms({
	budgetId,
	loan,
	currency,
	readOnly,
}: {
	budgetId: string;
	loan: PlannerLoan;
	currency: string;
	readOnly: boolean;
}) {
	const amountLocked = useAmountEditsLocked(readOnly);
	const isCard = loan.kind === "card";
	const [editing, setEditing] = useState(false);

	return (
		<div className="space-y-2">
			<p className="text-sm">
				{isCard
					? "This card has no minimum payment yet. Enter its APR and minimum payment to see a payoff date."
					: "This loan has no minimum payment yet. Enter its APR, minimum payment and due day to see a payoff date."}
			</p>
			{readOnly ? (
				<p className="text-muted-foreground">
					An Owner or Editor can add them.
				</p>
			) : (
				<>
					<Button
						type="button"
						size="sm"
						disabled={amountLocked}
						onClick={() => setEditing(true)}
					>
						{isCard ? "Add card terms" : "Add loan terms"}
					</Button>
					{amountLocked && (
						<p className="text-muted-foreground">Show amounts to add them.</p>
					)}
					<EditAccountDialog
						budgetId={budgetId}
						account={loan.account}
						currency={currency}
						open={editing}
						onOpenChange={setEditing}
					/>
				</>
			)}
		</div>
	);
}
