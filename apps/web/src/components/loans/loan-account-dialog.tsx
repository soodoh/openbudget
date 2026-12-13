import { useEffect, useState } from "react";
import {
	formatAprBasisPointsInput,
	parseAprPercentInput,
	parseDueDayInput,
} from "@/components/loans/loan-form-utils";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	ACCOUNT_TYPE_LABELS,
	BUDGET_MODE_LABELS,
	type BudgetMode,
	LOAN_ACCOUNT_TYPES,
	type LoanAccountType,
} from "@/lib/contracts/common";
import type {
	CarryingCreditCardDto,
	LoanAccountDto,
	LoanExpenseGroupDto,
} from "@/lib/contracts/loans";
import { formatMinorForInput } from "@/lib/currency";
import {
	useCreateLoanAccount,
	useUpdateCreditCardTerms,
	useUpdateLoanAccount,
} from "@/lib/hooks/use-loans";
import { evaluateMinorExpression } from "@/lib/math-expression";

const NO_PAIR_VALUE = "__none__";
const CREATE_NEW_CATEGORY_VALUE = "__create_new__";

export function LoanAccountDialog({
	budgetId,
	budgetMode,
	currency,
	expenseGroups = [],
	loan,
	open,
	onOpenChange,
	onSaved,
}: {
	budgetId: string;
	budgetMode: BudgetMode;
	currency: string;
	expenseGroups?: LoanExpenseGroupDto[];
	loan?: LoanAccountDto;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onSaved?: (saved: LoanAccountDto) => void;
}) {
	const isEdit = Boolean(loan);
	const createLoan = useCreateLoanAccount(budgetId);
	const updateLoan = useUpdateLoanAccount(budgetId);
	const isPending = createLoan.isPending || updateLoan.isPending;

	const [name, setName] = useState(loan?.name ?? "");
	const [type, setType] = useState<LoanAccountType>(loan?.type ?? "loan_auto");
	const [principal, setPrincipal] = useState(() =>
		loan ? formatMinorForInput(loan.principalBalance, currency) : "",
	);
	const [apr, setApr] = useState(() =>
		formatAprBasisPointsInput(loan?.profile.aprBasisPoints ?? 600),
	);
	const [minPayment, setMinPayment] = useState(() =>
		loan ? formatMinorForInput(loan.profile.minimumPayment, currency) : "",
	);
	const [escrow, setEscrow] = useState(() =>
		loan ? formatMinorForInput(loan.profile.monthlyEscrowFees, currency) : "0",
	);
	const [dueDay, setDueDay] = useState(() =>
		String(loan?.profile.paymentDueDay ?? 1),
	);
	const [pairChoice, setPairChoice] = useState<string>(
		loan?.profile.pairedCategoryId ?? NO_PAIR_VALUE,
	);
	const [newCategoryGroupId, setNewCategoryGroupId] = useState<string>(
		expenseGroups[0]?.id ?? "",
	);
	const [newCategoryName, setNewCategoryName] = useState("");
	const [targetAmount, setTargetAmount] = useState(() =>
		loan?.profile.pairedTargetAmount != null
			? formatMinorForInput(loan.profile.pairedTargetAmount, currency)
			: "",
	);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setName(loan?.name ?? "");
		setType(loan?.type ?? "loan_auto");
		setPrincipal(
			loan ? formatMinorForInput(loan.principalBalance, currency) : "",
		);
		setApr(loan ? formatAprBasisPointsInput(loan.profile.aprBasisPoints) : "");
		setMinPayment(
			loan ? formatMinorForInput(loan.profile.minimumPayment, currency) : "",
		);
		setEscrow(
			loan
				? formatMinorForInput(loan.profile.monthlyEscrowFees, currency)
				: "0",
		);
		setDueDay(String(loan?.profile.paymentDueDay ?? 1));
		setPairChoice(loan?.profile.pairedCategoryId ?? NO_PAIR_VALUE);
		setNewCategoryGroupId(expenseGroups[0]?.id ?? "");
		setNewCategoryName("");
		setTargetAmount(
			loan?.profile.pairedTargetAmount != null
				? formatMinorForInput(loan.profile.pairedTargetAmount, currency)
				: "",
		);
		setError(null);
	}, [open, loan, currency, expenseGroups]);

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		const trimmedName = name.trim();
		if (!trimmedName) {
			setError("Enter a loan account name.");
			return;
		}
		const aprBasisPoints = parseAprPercentInput(apr);
		if (aprBasisPoints === null) {
			setError("Enter a valid APR between 0% and 100%.");
			return;
		}
		const minimumPayment = evaluateMinorExpression(minPayment, currency);
		if (minimumPayment === null || minimumPayment < 0) {
			setError("Enter a valid non-negative minimum monthly payment.");
			return;
		}
		const monthlyEscrowFees = evaluateMinorExpression(escrow || "0", currency);
		if (monthlyEscrowFees === null || monthlyEscrowFees < 0) {
			setError("Enter a valid non-negative monthly escrow or fees amount.");
			return;
		}
		const paymentDueDay = parseDueDayInput(dueDay);
		if (paymentDueDay === null) {
			setError("Enter a payment due day between 1 and 31.");
			return;
		}

		let principalMinor = 0;
		if (!isEdit) {
			const parsedPrincipal = evaluateMinorExpression(
				principal || "0",
				currency,
			);
			if (parsedPrincipal === null || parsedPrincipal < 0) {
				setError("Enter a valid non-negative principal balance owed.");
				return;
			}
			principalMinor = parsedPrincipal;
		}

		let pairedCategoryId: string | null | undefined;
		let createPairedCategory: { groupId: string; name: string } | undefined;
		let parsedTargetAmount: number | undefined;

		if (budgetMode === "zero_based") {
			if (pairChoice === NO_PAIR_VALUE) {
				pairedCategoryId = isEdit ? null : undefined;
			} else if (pairChoice === CREATE_NEW_CATEGORY_VALUE) {
				if (!newCategoryGroupId || !newCategoryName.trim()) {
					setError("Select a Category Group and enter a new Category name.");
					return;
				}
				createPairedCategory = {
					groupId: newCategoryGroupId,
					name: newCategoryName.trim(),
				};
			} else {
				pairedCategoryId = pairChoice;
			}

			if (
				(pairedCategoryId || createPairedCategory) &&
				targetAmount.trim().length > 0
			) {
				const evaluatedTarget = evaluateMinorExpression(targetAmount, currency);
				if (evaluatedTarget === null || evaluatedTarget < minimumPayment) {
					setError(
						"Monthly Debt Payment Target must be at least the loan's minimum payment.",
					);
					return;
				}
				parsedTargetAmount = evaluatedTarget;
			}
		}

		setError(null);

		if (isEdit && loan) {
			updateLoan.mutate(
				{
					accountId: loan.accountId,
					name: trimmedName,
					type,
					aprBasisPoints,
					minimumPayment,
					monthlyEscrowFees,
					paymentDueDay,
					...(pairedCategoryId !== undefined ? { pairedCategoryId } : {}),
					...(createPairedCategory ? { createPairedCategory } : {}),
					...(parsedTargetAmount !== undefined
						? { targetAmount: parsedTargetAmount }
						: {}),
				},
				{
					onSuccess: (saved) => {
						onSaved?.(saved);
						onOpenChange(false);
					},
					onError: (err) =>
						setError(
							err instanceof Error ? err.message : "Failed to update loan",
						),
				},
			);
			return;
		}

		createLoan.mutate(
			{
				name: trimmedName,
				type,
				principalBalance: principalMinor,
				aprBasisPoints,
				minimumPayment,
				monthlyEscrowFees,
				paymentDueDay,
				...(pairedCategoryId ? { pairedCategoryId } : {}),
				...(createPairedCategory ? { createPairedCategory } : {}),
				...(parsedTargetAmount !== undefined
					? { targetAmount: parsedTargetAmount }
					: {}),
			},
			{
				onSuccess: (saved) => {
					onSaved?.(saved);
					onOpenChange(false);
				},
				onError: (err) =>
					setError(
						err instanceof Error ? err.message : "Failed to create loan",
					),
			},
		);
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>
						{isEdit ? "Edit Loan Account Terms" : "Add Loan Account"}
					</DialogTitle>
					<DialogDescription>
						{isEdit
							? "Update APR, minimum monthly payment, flat escrow/fees, and payment due day."
							: `Create an off-budget Loan Account in ${currency} for amortization and multi-debt payoff planning.`}
					</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<form onSubmit={handleSubmit} className="space-y-4">
					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="loan-dialog-name">Loan Name</Label>
							<Input
								id="loan-dialog-name"
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="Home Mortgage"
								required
							/>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="loan-dialog-type">Loan Subtype</Label>
							<Select
								value={type}
								onValueChange={(value) => value && setType(value)}
								items={ACCOUNT_TYPE_LABELS}
							>
								<SelectTrigger id="loan-dialog-type" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{LOAN_ACCOUNT_TYPES.map((value) => (
										<SelectItem key={value} value={value}>
											{ACCOUNT_TYPE_LABELS[value]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>

					{!isEdit && (
						<div className="space-y-1.5">
							<Label htmlFor="loan-dialog-principal">
								Current Principal Balance ({currency})
							</Label>
							<Input
								id="loan-dialog-principal"
								value={principal}
								onChange={(e) => setPrincipal(e.target.value)}
								placeholder="24500.00"
								required
							/>
						</div>
					)}

					<div className="grid grid-cols-2 gap-3">
						<div className="space-y-1.5">
							<Label htmlFor="loan-dialog-apr">APR (%)</Label>
							<Input
								id="loan-dialog-apr"
								value={apr}
								onChange={(e) => setApr(e.target.value)}
								placeholder="6.25"
								required
							/>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="loan-dialog-min-payment">
								Minimum Monthly Payment ({currency})
							</Label>
							<Input
								id="loan-dialog-min-payment"
								value={minPayment}
								onChange={(e) => setMinPayment(e.target.value)}
								placeholder="450.00"
								required
							/>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="loan-dialog-escrow">
								Monthly Escrow / Fees ({currency})
							</Label>
							<Input
								id="loan-dialog-escrow"
								value={escrow}
								onChange={(e) => setEscrow(e.target.value)}
								placeholder="0.00"
							/>
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="loan-dialog-due-day">
								Payment Due Day (1–31)
							</Label>
							<Input
								id="loan-dialog-due-day"
								value={dueDay}
								onChange={(e) => setDueDay(e.target.value)}
								placeholder="1"
								required
							/>
						</div>
					</div>

					{budgetMode === "zero_based" && expenseGroups.length > 0 && (
						<div className="space-y-3 rounded-lg border bg-muted/30 p-3">
							<div className="space-y-0.5">
								<p className="text-xs font-semibold">
									{BUDGET_MODE_LABELS.zero_based} Paired Expense Category
									(Optional)
								</p>
								<p className="text-xs text-muted-foreground">
									Pairs 1:1 with an expense Category and syncs a Monthly Debt
									Payment Target (&gt;= minimum payment).
								</p>
							</div>

							<div className="space-y-1.5">
								<Label htmlFor="loan-dialog-pair-category">
									Paired Expense Category
								</Label>
								<select
									id="loan-dialog-pair-category"
									className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
									value={pairChoice}
									onChange={(e) => setPairChoice(e.target.value)}
								>
									<option value={NO_PAIR_VALUE}>Not paired</option>
									<option value={CREATE_NEW_CATEGORY_VALUE}>
										+ Create &amp; pair new Category…
									</option>
									{expenseGroups.map((grp) => (
										<optgroup key={grp.id} label={grp.name}>
											{grp.categories.map((cat) => {
												const takenByOther =
													cat.pairedLoanAccountId !== null &&
													cat.pairedLoanAccountId !== loan?.accountId;
												return (
													<option
														key={cat.id}
														value={cat.id}
														disabled={takenByOther}
													>
														{cat.name}
														{takenByOther ? " (Already paired)" : ""}
													</option>
												);
											})}
										</optgroup>
									))}
								</select>
							</div>

							{pairChoice === CREATE_NEW_CATEGORY_VALUE && (
								<div className="grid gap-2 sm:grid-cols-2">
									<div className="space-y-1">
										<Label htmlFor="loan-dialog-new-cat-group">
											Category Group
										</Label>
										<select
											id="loan-dialog-new-cat-group"
											className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
											value={newCategoryGroupId}
											onChange={(e) => setNewCategoryGroupId(e.target.value)}
										>
											{expenseGroups.map((grp) => (
												<option key={grp.id} value={grp.id}>
													{grp.name}
												</option>
											))}
										</select>
									</div>
									<div className="space-y-1">
										<Label htmlFor="loan-dialog-new-cat-name">
											New Category Name
										</Label>
										<Input
											id="loan-dialog-new-cat-name"
											value={newCategoryName}
											onChange={(e) => setNewCategoryName(e.target.value)}
											placeholder={name.trim() || "Loan Payment"}
										/>
									</div>
								</div>
							)}

							{pairChoice !== NO_PAIR_VALUE && (
								<div className="space-y-1">
									<Label htmlFor="loan-dialog-target-amount">
										Monthly Debt Payment Target ({currency})
									</Label>
									<Input
										id="loan-dialog-target-amount"
										value={targetAmount}
										onChange={(e) => setTargetAmount(e.target.value)}
										placeholder="Defaults to Minimum Monthly Payment"
									/>
								</div>
							)}
						</div>
					)}

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={isPending}>
							{isPending
								? "Saving…"
								: isEdit
									? "Save Changes"
									: "Create Loan Account"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

export function CreditCardTermsDialog({
	budgetId,
	currency,
	card,
	open,
	onOpenChange,
}: {
	budgetId: string;
	currency: string;
	card: CarryingCreditCardDto;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const updateCardTerms = useUpdateCreditCardTerms(budgetId);
	const [apr, setApr] = useState(() =>
		formatAprBasisPointsInput(card.aprBasisPoints),
	);
	const [minPayment, setMinPayment] = useState(() =>
		card.minimumPayment != null
			? formatMinorForInput(card.minimumPayment, currency)
			: "",
	);
	const [dueDay, setDueDay] = useState(() =>
		card.paymentDueDay != null ? String(card.paymentDueDay) : "",
	);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setApr(formatAprBasisPointsInput(card.aprBasisPoints));
		setMinPayment(
			card.minimumPayment != null
				? formatMinorForInput(card.minimumPayment, currency)
				: "",
		);
		setDueDay(card.paymentDueDay != null ? String(card.paymentDueDay) : "");
		setError(null);
	}, [open, card, currency]);

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		const aprBasisPoints = apr.trim() ? parseAprPercentInput(apr) : null;
		if (apr.trim() && aprBasisPoints === null) {
			setError("Enter a valid APR between 0% and 100%.");
			return;
		}
		const minimumPayment = minPayment.trim()
			? evaluateMinorExpression(minPayment, currency)
			: null;
		if (minPayment.trim() && (minimumPayment === null || minimumPayment < 0)) {
			setError("Enter a valid non-negative minimum monthly payment.");
			return;
		}
		const paymentDueDay = dueDay.trim() ? parseDueDayInput(dueDay) : null;
		if (dueDay.trim() && paymentDueDay === null) {
			setError("Enter a payment due day between 1 and 31.");
			return;
		}

		setError(null);
		updateCardTerms.mutate(
			{
				accountId: card.accountId,
				aprBasisPoints,
				minimumPayment,
				paymentDueDay,
			},
			{
				onSuccess: () => onOpenChange(false),
				onError: (err) =>
					setError(
						err instanceof Error
							? err.message
							: "Failed to update Credit Card terms",
					),
			},
		);
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Edit Credit Card Payoff Terms</DialogTitle>
					<DialogDescription>
						Configure APR and minimum monthly payment on {card.name} so it
						participates accurately in the Loan Planner.
					</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<form onSubmit={handleSubmit} className="space-y-4">
					<div className="grid grid-cols-3 gap-3">
						<div className="space-y-1.5">
							<Label htmlFor="cc-terms-apr">APR (%)</Label>
							<Input
								id="cc-terms-apr"
								value={apr}
								onChange={(e) => setApr(e.target.value)}
								placeholder="22.90"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="cc-terms-min">Min Payment ({currency})</Label>
							<Input
								id="cc-terms-min"
								value={minPayment}
								onChange={(e) => setMinPayment(e.target.value)}
								placeholder="145.00"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="cc-terms-due">Due Day (1–31)</Label>
							<Input
								id="cc-terms-due"
								value={dueDay}
								onChange={(e) => setDueDay(e.target.value)}
								placeholder="18"
							/>
						</div>
					</div>

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={updateCardTerms.isPending}>
							{updateCardTerms.isPending ? "Saving…" : "Save Terms"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
