import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { TargetSpec } from "@/lib/contracts/budget";
import {
	TARGET_CADENCE_LABELS,
	TARGET_ROLLOVER_BEHAVIOR_LABELS,
} from "@/lib/contracts/common";
import {
	type LoanPairing,
	monthlyTargetAmount,
	PAIRED_TARGET_AMOUNT_REQUIRED,
	PAIRED_TARGET_BELOW_MINIMUM,
	PAIRED_TARGET_LABEL,
	pairingReplacesTarget,
} from "@/lib/contracts/loan-pairing";
import { formatCurrency } from "@/lib/currency";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import type { LoanPairingOptions } from "@/lib/hooks/use-loan-pairing";
import { evaluateMinorExpression } from "@/lib/math-expression";

const NOT_PAIRED = "none";
const NEW_CATEGORY = "new";

/** A loan's **Paired Category** as chosen and typed. */
export interface LoanPairingDraft {
	/** A Category ID, `NOT_PAIRED` or `NEW_CATEGORY`. */
	choice: string;
	newName: string;
	newGroupId: string;
	/** Empty for the amount pairing sets by itself. */
	amount: string;
}

export function toLoanPairingDraft(
	pairedCategoryId: string | null,
): LoanPairingDraft {
	return {
		choice: pairedCategoryId ?? NOT_PAIRED,
		newName: "",
		newGroupId: "",
		amount: "",
	};
}

/** The Target of the Category the draft names, or null. */
function chosenTarget(
	draft: LoanPairingDraft,
	{ groups }: LoanPairingOptions,
): TargetSpec | null {
	return (
		groups
			.flatMap(({ categories }) => categories)
			.find(({ id }) => id === draft.choice)?.plan.target ?? null
	);
}

/**
 * The pairing to save (null to unpair), undefined when the draft changes
 * nothing, or the reason it can't be saved.
 */
export function parseLoanPairingDraft(
	draft: LoanPairingDraft,
	{
		pairedCategoryId,
		minimumPayment,
		options,
		currency,
	}: {
		pairedCategoryId: string | null;
		minimumPayment: number;
		/** Null until they load, when the draft can't have changed. */
		options: LoanPairingOptions | null;
		currency: string;
	},
): LoanPairing | null | undefined | string {
	if (!options) return undefined;
	const isCurrent = draft.choice === (pairedCategoryId ?? NOT_PAIRED);
	const typed = draft.amount.trim();
	if (draft.choice === NOT_PAIRED) return isCurrent ? undefined : null;
	if (isCurrent && typed === "") return undefined;

	let amount: { targetAmount?: number } = {};
	if (typed !== "") {
		const targetAmount = evaluateMinorExpression(typed, currency);
		if (targetAmount === null || targetAmount < 0)
			return "Enter a valid monthly Target, such as 450.00.";
		if (targetAmount < minimumPayment) return `${PAIRED_TARGET_BELOW_MINIMUM}.`;
		const kept = isCurrent
			? 0
			: monthlyTargetAmount(chosenTarget(draft, options));
		if (targetAmount < kept)
			return `Pairing keeps this Category's higher Target. Enter ${formatCurrency(kept, currency)} or more, or leave it empty.`;
		amount = { targetAmount };
	}
	if (minimumPayment === 0 && !amount.targetAmount)
		return `${PAIRED_TARGET_AMOUNT_REQUIRED}.`;
	if (draft.choice !== NEW_CATEGORY)
		return { categoryId: draft.choice, ...amount };
	const name = draft.newName.trim();
	if (!name || !draft.newGroupId)
		return "Enter a name and choose a Category Group for the new Category.";
	return { newCategory: { groupId: draft.newGroupId, name }, ...amount };
}

/**
 * A loan's **Paired Category** for the Add and Edit Account dialogs. It warns
 * before pairing replaces a Target that isn't a monthly set-aside one. Hide
 * Amounts locks it, because pairing sets a Target amount.
 */
export function LoanPairingFields({
	idPrefix,
	draft,
	pairedCategoryId,
	options,
	error,
	currency,
	onChange,
}: {
	idPrefix: string;
	draft: LoanPairingDraft;
	pairedCategoryId: string | null;
	options: LoanPairingOptions | null;
	error: Error | null;
	currency: string;
	onChange: (patch: Partial<LoanPairingDraft>) => void;
}) {
	const locked = useHideAmounts();
	const formatAmount = useFormatAmount();
	const hintId = `${idPrefix}-pairing-hint`;
	if (!options)
		return (
			<fieldset className="rounded-lg border p-3 text-xs text-muted-foreground">
				<legend className="px-1 text-sm font-medium text-foreground">
					Paired Category
				</legend>
				{error ? (
					<p role="alert" className="text-destructive">
						Couldn't load Categories to pair.
					</p>
				) : (
					<p role="status">Loading Categories…</p>
				)}
			</fieldset>
		);

	const { groups } = options;
	const isCurrent = draft.choice === pairedCategoryId;
	const target = chosenTarget(draft, options);
	const setAside = monthlyTargetAmount(target);
	const categoryLabels = {
		[NOT_PAIRED]: "Not paired",
		[NEW_CATEGORY]: "New Category…",
		...Object.fromEntries(
			groups.flatMap(({ categories }) =>
				categories.map(({ id, name }) => [id, name]),
			),
		),
	};
	const groupLabels = Object.fromEntries(
		groups.map(({ id, name }) => [id, name]),
	);

	return (
		<fieldset className="grid grid-cols-1 gap-3 rounded-lg border p-3 sm:grid-cols-2">
			<legend className="px-1 text-sm font-medium">Paired Category</legend>
			<p id={hintId} className="text-xs text-muted-foreground sm:col-span-2">
				{locked
					? "Show amounts to change it."
					: "Optional. Keeps a monthly Target on a Category, so the budget sets money aside for the payment."}
			</p>
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-pairing`}>Category</Label>
				<Select
					value={draft.choice}
					onValueChange={(value) => value && onChange({ choice: value })}
					items={categoryLabels}
					disabled={locked}
				>
					<SelectTrigger
						id={`${idPrefix}-pairing`}
						className="w-full"
						aria-describedby={hintId}
					>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value={NOT_PAIRED}>
							{categoryLabels[NOT_PAIRED]}
						</SelectItem>
						{groups.length > 0 && (
							<SelectItem value={NEW_CATEGORY}>
								{categoryLabels[NEW_CATEGORY]}
							</SelectItem>
						)}
						{groups
							.filter(({ categories }) => categories.length > 0)
							.map((group) => (
								<SelectGroup key={group.id}>
									<SelectLabel>{group.name}</SelectLabel>
									{group.categories.map(({ id, name }) => (
										<SelectItem key={id} value={id}>
											{name}
										</SelectItem>
									))}
								</SelectGroup>
							))}
					</SelectContent>
				</Select>
			</div>
			{draft.choice !== NOT_PAIRED && (
				<div className="space-y-1.5">
					<Label htmlFor={`${idPrefix}-pairing-amount`}>
						Monthly Target ({currency})
					</Label>
					<Input
						id={`${idPrefix}-pairing-amount`}
						inputMode="decimal"
						value={locked && draft.amount ? AMOUNT_MASK : draft.amount}
						disabled={locked}
						aria-describedby={`${idPrefix}-pairing-amount-hint`}
						onChange={(event) => onChange({ amount: event.target.value })}
					/>
					<p
						id={`${idPrefix}-pairing-amount-hint`}
						className="text-xs text-muted-foreground"
					>
						{isCurrent
							? `Now ${formatAmount(setAside, currency)}. Leave empty to keep it.`
							: setAside > 0
								? `Leave empty to keep this Category's ${formatAmount(setAside, currency)}, or the minimum payment if that is higher.`
								: "Leave empty to set aside the minimum payment."}
					</p>
				</div>
			)}
			{draft.choice === NEW_CATEGORY && (
				<>
					<div className="space-y-1.5">
						<Label htmlFor={`${idPrefix}-pairing-name`}>
							New Category Name
						</Label>
						<Input
							id={`${idPrefix}-pairing-name`}
							value={draft.newName}
							disabled={locked}
							onChange={(event) => onChange({ newName: event.target.value })}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor={`${idPrefix}-pairing-group`}>Category Group</Label>
						<Select
							value={draft.newGroupId || null}
							onValueChange={(value) =>
								value && onChange({ newGroupId: value })
							}
							items={groupLabels}
							disabled={locked}
						>
							<SelectTrigger
								id={`${idPrefix}-pairing-group`}
								className="w-full"
							>
								<SelectValue placeholder="Choose a group" />
							</SelectTrigger>
							<SelectContent>
								{groups.map(({ id, name }) => (
									<SelectItem key={id} value={id}>
										{name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</>
			)}
			{target && !isCurrent && pairingReplacesTarget(target) && (
				<p
					role="status"
					className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs sm:col-span-2"
				>
					Pairing replaces this Category's Target (
					{TARGET_CADENCE_LABELS[target.cadence]} ·{" "}
					{TARGET_ROLLOVER_BEHAVIOR_LABELS[target.rolloverBehavior]}) with a{" "}
					{PAIRED_TARGET_LABEL} Target.
				</p>
			)}
		</fieldset>
	);
}
