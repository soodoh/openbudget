import { useState } from "react";
import { MoneyInput } from "@/components/money-input";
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
import type { AccountType, Minor } from "@/lib/contracts/common";
import {
	createPayDownGoalInput,
	isTrackedByGoal,
	type LiabilityAccountDto,
	type LiabilityLinkInput,
	type LiabilityTerms,
	liabilityTermsRefusal,
	MAX_LIABILITY_APR_BPS,
	type PayDownGoalDto,
	updatePayDownGoalInput,
} from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useForecastStructure } from "@/lib/hooks/use-forecast";
import { combinedMinimumPayment } from "@/lib/planning/loan-planner";
import type { GoalFormSubmitPayload } from "./goal-form-dialog";
import { parsePercentToBps } from "./parse-percent";

const NO_CATEGORY = "none";
const NO_CATEGORY_LABEL = "No expense Category";

interface LiabilityDraft {
	accountId: string;
	accountName: string;
	accountType: AccountType;
	/** Set when the account saves its own terms. */
	loanTerms: LiabilityTerms | null;
	/** Whether its minimum counts in this Goal's Monthly Planned. */
	tracked: boolean;
	selected: boolean;
	aprText: string;
	minimumPayment: Minor;
	monthlyEscrowFees: Minor;
	expenseCategoryId: string | null;
}

/** Every account that can be linked, plus any linked one that no longer can. */
function initialDrafts(
	accounts: readonly LiabilityAccountDto[],
	goal: PayDownGoalDto | null,
): LiabilityDraft[] {
	const linked = goal?.liabilities ?? [];
	const linkedDrafts = linked.map(
		(liability): LiabilityDraft => ({
			accountId: liability.accountId,
			accountName: liability.accountName,
			accountType: liability.accountType,
			loanTerms: liability.hasLoanProfile ? liability : null,
			tracked: isTrackedByGoal(liability),
			selected: true,
			aprText: (liability.aprBasisPoints / 100).toString(),
			minimumPayment: liability.minimumPayment,
			monthlyEscrowFees: liability.monthlyEscrowFees,
			expenseCategoryId: liability.expenseCategoryId,
		}),
	);
	const otherDrafts = accounts
		.filter(
			({ accountId }) => !linked.some((link) => link.accountId === accountId),
		)
		.map(
			({ accountId, accountName, accountType, loanTerms }): LiabilityDraft => ({
				accountId,
				accountName,
				accountType,
				loanTerms,
				tracked: true,
				selected: false,
				aprText: "",
				minimumPayment: loanTerms?.minimumPayment ?? 0,
				monthlyEscrowFees: loanTerms?.monthlyEscrowFees ?? 0,
				expenseCategoryId: null,
			}),
		);
	return [...linkedDrafts, ...otherDrafts];
}

/** The link to save, or the reason it can't be. */
function toLinkInput(draft: LiabilityDraft): LiabilityLinkInput | string {
	const { accountId, expenseCategoryId, minimumPayment, monthlyEscrowFees } =
		draft;
	if (draft.loanTerms) return { accountId, expenseCategoryId };
	const apr = parsePercentToBps(draft.aprText);
	if (apr === "invalid")
		return `APR for ${draft.accountName} must be a number.`;
	const refusal = liabilityTermsRefusal({
		aprBasisPoints: apr ?? 0,
		minimumPayment,
		monthlyEscrowFees,
	});
	if (refusal) return `${draft.accountName}: ${refusal}.`;
	return {
		accountId,
		expenseCategoryId,
		aprBasisPoints: apr,
		minimumPayment,
		monthlyEscrowFees,
	};
}

/** Creates or edits a **Pay Down** **Goal** and its linked liabilities. */
export function PayDownGoalFormDialog({
	budgetId,
	open,
	onOpenChange,
	editingGoal,
	liabilityAccounts,
	currency,
	saving,
	error,
	onSubmit,
}: {
	budgetId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	editingGoal: PayDownGoalDto | null;
	liabilityAccounts: LiabilityAccountDto[];
	currency: string;
	saving: boolean;
	error: string | null;
	onSubmit: (payload: GoalFormSubmitPayload) => void;
}) {
	const formatAmount = useFormatAmount();
	const [name, setName] = useState(editingGoal?.name ?? "");
	const [drafts, setDrafts] = useState(() =>
		initialDrafts(liabilityAccounts, editingGoal),
	);
	/** Null follows the combined minimum until a payment is typed. */
	const [typedMonthly, setTypedMonthly] = useState<Minor | null>(
		editingGoal?.monthlyPlanned ?? null,
	);
	const [validationError, setValidationError] = useState<string | null>(null);

	const { data: structure } = useForecastStructure(budgetId);
	const expenseCategories = (structure?.groups ?? [])
		.filter(({ kind }) => kind === "expense")
		.flatMap(({ categories }) => categories);

	const selected = drafts.filter((draft) => draft.selected);
	const minimum = combinedMinimumPayment(
		selected.filter(({ tracked }) => tracked),
	);
	const monthlyPlanned = typedMonthly ?? minimum;

	function patchDraft(accountId: string, patch: Partial<LiabilityDraft>) {
		setDrafts((current) =>
			current.map((draft) =>
				draft.accountId === accountId ? { ...draft, ...patch } : draft,
			),
		);
	}

	function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const liabilities: LiabilityLinkInput[] = [];
		for (const draft of selected) {
			const link = toLinkInput(draft);
			if (typeof link === "string") {
				setValidationError(link);
				return;
			}
			liabilities.push(link);
		}
		if (monthlyPlanned < minimum) {
			setValidationError(
				`Monthly Planned must be at least the combined minimum of ${formatAmount(minimum, currency)}.`,
			);
			return;
		}
		const fields = { name, monthlyPlanned, liabilities };
		if (editingGoal) {
			const parsed = updatePayDownGoalInput.safeParse(fields);
			if (!parsed.success) {
				setValidationError(parsed.error.issues[0].message);
				return;
			}
			setValidationError(null);
			onSubmit({ mode: "edit", goalId: editingGoal.id, input: parsed.data });
			return;
		}
		const parsed = createPayDownGoalInput.safeParse({
			kind: "pay_down",
			...fields,
		});
		if (!parsed.success) {
			setValidationError(parsed.error.issues[0].message);
			return;
		}
		setValidationError(null);
		onSubmit({ mode: "create", input: parsed.data });
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>
						{editingGoal ? "Edit Pay Down Goal" : "New Pay Down Goal"}
					</DialogTitle>
					<DialogDescription>
						Link the debts to pay down and plan one monthly payment for them.
					</DialogDescription>
				</DialogHeader>

				<form onSubmit={handleSubmit} className="space-y-4">
					<div className="space-y-1.5">
						<Label htmlFor="pay-down-name">Goal name</Label>
						<Input
							id="pay-down-name"
							placeholder="Debt Free"
							value={name}
							onChange={(event) => setName(event.target.value)}
							required
						/>
					</div>

					<fieldset className="space-y-2">
						<legend className="text-sm font-medium">Liability accounts</legend>
						{drafts.length === 0 && (
							<p className="text-xs text-muted-foreground">
								Add a credit card, Loan Account or Other Liability account to
								pay down first.
							</p>
						)}
						{drafts.map((draft) => (
							<LiabilityFields
								key={draft.accountId}
								draft={draft}
								currency={currency}
								expenseCategories={expenseCategories}
								onChange={(patch) => patchDraft(draft.accountId, patch)}
							/>
						))}
					</fieldset>

					<div className="space-y-1.5">
						<Label htmlFor="pay-down-monthly-planned">Monthly Planned</Label>
						<MoneyInput
							id="pay-down-monthly-planned"
							label="Monthly Planned"
							value={monthlyPlanned}
							currency={currency}
							onChange={setTypedMonthly}
							className="h-9 w-full text-sm"
						/>
						<p className="text-xs text-muted-foreground">
							Combined minimum: {formatAmount(minimum, currency)}
						</p>
					</div>

					{(validationError || error) && (
						<p role="alert" className="text-xs text-destructive">
							{validationError ?? error}
						</p>
					)}

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
							disabled={saving}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={saving}>
							{saving
								? "Saving…"
								: editingGoal
									? "Save changes"
									: "Create Pay Down Goal"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** One account's checkbox and, once linked, its terms and expense Category. */
function LiabilityFields({
	draft,
	currency,
	expenseCategories,
	onChange,
}: {
	draft: LiabilityDraft;
	currency: string;
	expenseCategories: { id: string; name: string; isHidden: boolean }[];
	onChange: (patch: Partial<LiabilityDraft>) => void;
}) {
	const formatAmount = useFormatAmount();
	const { accountId, accountName, accountType, loanTerms } = draft;
	const categoryOptions = expenseCategories.filter(
		({ id, isHidden }) => !isHidden || id === draft.expenseCategoryId,
	);
	return (
		<div className="rounded-lg border p-3 text-xs">
			<label className="flex items-center gap-2 text-sm font-medium">
				<input
					type="checkbox"
					checked={draft.selected}
					onChange={(event) => onChange({ selected: event.target.checked })}
					className="size-4 accent-primary"
				/>
				{accountName}
			</label>
			{draft.selected && (
				<div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
					{loanTerms ? (
						<p className="text-muted-foreground sm:col-span-3">
							{accountType === "credit_card"
								? "From its credit card"
								: "From its Loan Account"}
							: {(loanTerms.aprBasisPoints / 100).toFixed(2)}% APR,{" "}
							{formatAmount(loanTerms.minimumPayment, currency)}/mo minimum
							{accountType !== "credit_card" &&
								`, including ${formatAmount(loanTerms.monthlyEscrowFees, currency)} escrow and fees`}
							.
						</p>
					) : (
						<>
							<div className="space-y-1.5">
								<Label htmlFor={`apr-${accountId}`}>APR %</Label>
								<Input
									id={`apr-${accountId}`}
									aria-label={`APR % for ${accountName}`}
									type="number"
									inputMode="decimal"
									min={0}
									max={MAX_LIABILITY_APR_BPS / 100}
									step="0.01"
									placeholder="e.g. 6.25"
									value={draft.aprText}
									onChange={(event) =>
										onChange({ aprText: event.target.value })
									}
								/>
							</div>
							<div className="space-y-1.5">
								<Label htmlFor={`minimum-${accountId}`}>Minimum payment</Label>
								<MoneyInput
									id={`minimum-${accountId}`}
									label={`Minimum payment for ${accountName}`}
									value={draft.minimumPayment}
									currency={currency}
									onChange={(minimumPayment) => onChange({ minimumPayment })}
									className="w-full text-sm"
								/>
							</div>
							<div className="space-y-1.5">
								<Label htmlFor={`escrow-${accountId}`}>
									Escrow and fees in it
								</Label>
								<MoneyInput
									id={`escrow-${accountId}`}
									label={`Escrow and fees for ${accountName}`}
									value={draft.monthlyEscrowFees}
									currency={currency}
									onChange={(monthlyEscrowFees) =>
										onChange({ monthlyEscrowFees })
									}
									className="w-full text-sm"
								/>
							</div>
						</>
					)}
					<div className="space-y-1.5 sm:col-span-3">
						<Label htmlFor={`category-${accountId}`}>
							Expense Category that also pays it (optional)
						</Label>
						<Select
							value={draft.expenseCategoryId ?? NO_CATEGORY}
							onValueChange={(value) =>
								onChange({
									expenseCategoryId: value === NO_CATEGORY ? null : value,
								})
							}
							items={{
								[NO_CATEGORY]: NO_CATEGORY_LABEL,
								...Object.fromEntries(
									categoryOptions.map(({ id, name }) => [id, name]),
								),
							}}
						>
							<SelectTrigger
								id={`category-${accountId}`}
								aria-label={`Expense Category for ${accountName}`}
								className="w-full"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value={NO_CATEGORY}>{NO_CATEGORY_LABEL}</SelectItem>
								{categoryOptions.map(({ id, name }) => (
									<SelectItem key={id} value={id}>
										{name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</div>
			)}
		</div>
	);
}
