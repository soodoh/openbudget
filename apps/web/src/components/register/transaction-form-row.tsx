import {
	ArrowLeftRight,
	CheckCircle2,
	EyeOff,
	Lock,
	Split,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { GoalLinkSelect } from "@/components/goals/goal-link-controls";
import { MemberAttributionSelect } from "@/components/member-attribution-controls";
import { TagPicker } from "@/components/tags/tag-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import type { GridGroup, MemberAvatarDto } from "@/lib/contracts/budget";
import {
	accountClassificationLabel,
	autofillCategoryId,
	type BudgetMode,
	isCrossBoundaryTransfer,
	type Minor,
	TRANSACTION_HIDE_ACTION_LABELS,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import {
	type GoalLink,
	goalLinkAmountRefusal,
	goalLinkOf,
	type LinkableGoal,
} from "@/lib/contracts/goals";
import type {
	AccountSummary,
	CreateTransactionInput,
	PayeeSummary,
	TagSummary,
	TransactionDto,
	UpdateTransactionInput,
} from "@/lib/contracts/ledger";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import { usePayees } from "@/lib/hooks/use-payees";
import { useTags } from "@/lib/hooks/use-tags";
import {
	useCreateTransaction,
	useUpdateTransaction,
} from "@/lib/hooks/use-transactions";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import { findCategoryName, getTodayDay } from "./register-constants";
import {
	createEmptySplitLine,
	SplitEditor,
	type SplitLineState,
	splitAmountInputs,
	validateSplitLines,
} from "./split-editor";
import { SplitTransferParentLink } from "./split-transfer-parent-link";

const RTA_VALUE = "__rta__";
const SPLIT_VALUE = "__split__";
const NO_ACCOUNT_VALUE = "__none__";

interface TransactionFormRowProps {
	budgetId: string;
	budgetMode?: BudgetMode;
	accounts: AccountSummary[];
	groups: GridGroup[];
	tags?: TagSummary[];
	attributionMembers?: readonly MemberAvatarDto[];
	/** The Budget's Goals; only a Forecast Mode Budget has any to link. */
	goals?: readonly LinkableGoal[];
	currency: string;
	defaultAccountId?: string;
	initialTransferAccountId?: string;
	mode: "create" | "edit";
	transaction?: TransactionDto;
	onCancel: () => void;
	/** Gets the row as the server saved it. */
	onSaved?: (saved: TransactionDto) => void;
}

function initialSplitsFromTransaction(
	tx: TransactionDto | undefined,
	currency: string,
): SplitLineState[] {
	if (!tx || tx.splits.length === 0) {
		return [createEmptySplitLine(0), createEmptySplitLine(1)];
	}
	const parentAttribution = tx.attributedUserId ?? null;
	return tx.splits.map((s) => {
		const goalLink = goalLinkOf(s);
		return {
			id: s.id,
			persistedId: s.id,
			categoryId: s.categoryId,
			payeeId: s.payeeId,
			transferAccountId: s.transferAccountId,
			memo: s.memo ?? "",
			...splitAmountInputs(s.amount, currency),
			tagIds: s.tags.map((t) => t.id),
			selectedTags: s.tags,
			...(s.attributedUserId !== undefined &&
			s.attributedUserId !== parentAttribution
				? { attributedUserId: s.attributedUserId }
				: {}),
			...(goalLink ? { goalLink } : {}),
		};
	});
}

export function TransactionFormRow({
	budgetId,
	budgetMode = "zero_based",
	accounts,
	groups,
	tags: tagsProp,
	attributionMembers,
	goals,
	currency,
	defaultAccountId,
	initialTransferAccountId,
	mode,
	transaction,
	onCancel,
	onSaved,
}: TransactionFormRowProps) {
	const formId = useId();
	const isEdit = mode === "edit" && Boolean(transaction);
	const isEditingTransfer = Boolean(
		isEdit && transaction?.transferTransactionId,
	);
	const isReconciled = Boolean(isEdit && transaction?.reconciled);
	const splitTransferParent = transaction?.splitTransferParent;
	const postingLocked = isReconciled || Boolean(splitTransferParent);
	const canToggleHide = !isEdit || transaction?.entryKind === "normal";
	const resolvedInitialTransferAccountId = isEditingTransfer
		? (initialTransferAccountId ?? "")
		: "";
	const openAccounts = useMemo(
		() => accounts.filter((a) => !a.closed),
		[accounts],
	);

	const initialAccountId =
		transaction?.accountId ?? defaultAccountId ?? openAccounts[0]?.id ?? "";

	const [accountId, setAccountId] = useState(initialAccountId);
	const [date, setDate] = useState(transaction?.date ?? getTodayDay());
	const [isTransfer, setIsTransfer] = useState(
		Boolean(transaction?.transferTransactionId),
	);
	const [transferAccountId, setTransferAccountId] = useState<string>(
		resolvedInitialTransferAccountId,
	);
	const [payeeId, setPayeeId] = useState<string | null>(
		transaction?.payeeId ?? null,
	);
	const [payeeText, setPayeeText] = useState(transaction?.payeeName ?? "");
	const [payeeMenuOpen, setPayeeMenuOpen] = useState(false);

	const [isSplit, setIsSplit] = useState(
		Boolean(transaction && transaction.splits.length > 0),
	);
	const [categoryId, setCategoryId] = useState<string | null>(
		transaction?.categoryId ?? null,
	);
	const [categoryDirty, setCategoryDirty] = useState(false);
	const [initialSplitLines] = useState(() =>
		initialSplitsFromTransaction(transaction, currency),
	);
	const [splitLines, setSplitLines] = useState(initialSplitLines);
	const [memo, setMemo] = useState(transaction?.memo ?? "");
	const [reviewNote, setReviewNote] = useState(transaction?.reviewNote ?? "");
	const [isHidden, setIsHidden] = useState(transaction?.isHidden ?? false);
	const [outflow, setOutflow] = useState(() =>
		transaction && transaction.amount < 0
			? formatMinorForInput(Math.abs(transaction.amount), currency)
			: "",
	);
	const [inflow, setInflow] = useState(() =>
		transaction &&
		(transaction.amount > 0 ||
			(splitTransferParent && transaction.amount === 0))
			? formatMinorForInput(transaction.amount, currency)
			: "",
	);
	const [cleared, setCleared] = useState(transaction?.cleared ?? false);
	const [tagIds, setTagIds] = useState<string[]>(
		() => transaction?.tags.map((t) => t.id) ?? [],
	);
	const [attributedUserId, setAttributedUserId] = useState<string | null>(
		() => {
			if (transaction) return transaction.attributedUserId ?? null;
			const acct = accounts.find((a) => a.id === initialAccountId);
			return acct?.attributedUserId ?? null;
		},
	);
	const [attributionDirty, setAttributionDirty] = useState(false);
	const [goalLink, setGoalLink] = useState<GoalLink | null>(() =>
		transaction ? goalLinkOf(transaction) : null,
	);
	const [validationError, setValidationError] = useState<string | null>(null);
	const splitPreferenceKey = `openbudget:register:split-editor:${budgetId}`;
	const [splitEditorExpanded, setSplitEditorExpanded] = useState(() => {
		try {
			return (
				globalThis.localStorage?.getItem(splitPreferenceKey) !== "collapsed"
			);
		} catch {
			return true;
		}
	});

	const payeeContainerRef = useRef<HTMLDivElement>(null);

	const { data: payees = [] } = usePayees(budgetId);
	const { data: queriedTags = [] } = useTags(tagsProp ? "" : budgetId);
	const budgetTags = tagsProp ?? queriedTags;
	const createTransaction = useCreateTransaction(budgetId);
	const updateTransaction = useUpdateTransaction(budgetId);

	const isPending = createTransaction.isPending || updateTransaction.isPending;

	useEffect(() => {
		if (!accountId && openAccounts.length > 0) {
			const fallback = defaultAccountId ?? openAccounts[0].id;
			setAccountId(fallback);
			if (!isEdit && !attributionDirty) {
				const acct = accounts.find((a) => a.id === fallback);
				setAttributedUserId(acct?.attributedUserId ?? null);
			}
		}
	}, [
		accountId,
		accounts,
		attributionDirty,
		defaultAccountId,
		isEdit,
		openAccounts,
	]);

	useEffect(() => {
		function handleOutsideClick(event: MouseEvent) {
			if (
				payeeContainerRef.current &&
				!payeeContainerRef.current.contains(event.target as Node)
			) {
				setPayeeMenuOpen(false);
			}
		}
		document.addEventListener("mousedown", handleOutsideClick);
		return () => document.removeEventListener("mousedown", handleOutsideClick);
	}, []);

	const sourceAccount = useMemo(
		() => accounts.find((a) => a.id === accountId),
		[accounts, accountId],
	);
	const destinationAccount = useMemo(
		() => accounts.find((a) => a.id === transferAccountId),
		[accounts, transferAccountId],
	);
	const transferTargets = useMemo(
		() => openAccounts.filter((a) => a.id !== accountId),
		[openAccounts, accountId],
	);

	// Category is disabled for transfers when both legs are on-budget (or both off-budget).
	// Category IS allowed when transferring between an on-budget account and a tracking account.
	const categoryDisabledForTransfer = useMemo(() => {
		if (!isTransfer) return false;
		if (!sourceAccount) return true;
		if (!destinationAccount) {
			return !(isEditingTransfer && transaction?.categoryId !== null);
		}
		return !isCrossBoundaryTransfer(sourceAccount, destinationAccount);
	}, [
		isTransfer,
		sourceAccount,
		destinationAccount,
		isEditingTransfer,
		transaction?.categoryId,
	]);

	const evaluatedAmount = useMemo((): {
		valid: boolean;
		amount: Minor;
		isExpression: boolean;
	} => {
		const outText = outflow.trim();
		const inText = inflow.trim();
		if (!outText && !inText) {
			return { valid: true, amount: 0, isExpression: false };
		}
		if (outText) {
			const val = evaluateMinorExpression(outText, currency);
			return {
				valid: val !== null,
				amount: val !== null ? -Math.abs(val) : 0,
				isExpression: /[+\-*/()]/.test(outText),
			};
		}
		const val = evaluateMinorExpression(inText, currency);
		return {
			valid: val !== null,
			amount: val !== null ? Math.abs(val) : 0,
			isExpression: /[+\-*/()]/.test(inText),
		};
	}, [outflow, inflow, currency]);

	const splitLinesChanged =
		!transaction?.splits.length || splitLines !== initialSplitLines;
	const validateSplitPosting =
		isSplit &&
		!isReconciled &&
		(splitLinesChanged ||
			accountId !== transaction?.accountId ||
			date !== transaction?.date ||
			evaluatedAmount.amount !== transaction?.amount);
	const splitValidation = useMemo(
		() =>
			isSplit
				? validateSplitLines(splitLines, evaluatedAmount, currency, {
						accounts,
						source: sourceAccount,
						budgetMode,
						...(attributionMembers
							? { parentAttributedUserId: attributedUserId }
							: {}),
					})
				: null,
		[
			isSplit,
			splitLines,
			evaluatedAmount,
			currency,
			accounts,
			sourceAccount,
			budgetMode,
			attributionMembers,
			attributedUserId,
		],
	);

	// Hidden payees stay in `payees` so an exact typed name still reuses them.
	const filteredPayees = useMemo(() => {
		const term = payeeText.trim().toLowerCase();
		return payees
			.filter((p) => !p.isHidden && p.name.toLowerCase().includes(term))
			.slice(0, 12);
	}, [payees, payeeText]);

	const filteredTransferTargets = useMemo(() => {
		const term = payeeText.trim().toLowerCase();
		if (!term) return transferTargets;
		return transferTargets.filter(
			(a) => a.name.toLowerCase().includes(term) || "transfer".includes(term),
		);
	}, [transferTargets, payeeText]);

	function handleSelectPayee(selected: PayeeSummary) {
		setPayeeId(selected.id);
		setPayeeText(selected.name);
		setPayeeMenuOpen(false);
		setIsTransfer(false);
		setTransferAccountId("");

		// Auto-fill the payee's category when category is currently empty
		const autofill = autofillCategoryId(selected);
		if (autofill && !categoryId && !isSplit) {
			setCategoryId(autofill);
		}
	}

	function handleSelectTransferTarget(targetAccount: AccountSummary) {
		setIsTransfer(true);
		setTransferAccountId(targetAccount.id);
		setPayeeId(null);
		setPayeeText("");
		setPayeeMenuOpen(false);
		setIsSplit(false);

		const source = accounts.find((a) => a.id === accountId);
		if (source && source.onBudget === targetAccount.onBudget) {
			setCategoryId(null);
		}
	}

	function handleToggleTransfer(nextTransfer: boolean) {
		if (isReconciled) return;
		setIsTransfer(nextTransfer);
		if (nextTransfer) {
			setIsSplit(false);
			setPayeeId(null);
			const nextTarget =
				transferAccountId && transferAccountId !== accountId
					? transferAccountId
					: (transferTargets[0]?.id ?? "");
			setTransferAccountId(nextTarget);
			const dest = accounts.find((a) => a.id === nextTarget);
			if (sourceAccount && dest && sourceAccount.onBudget === dest.onBudget) {
				setCategoryId(null);
			}
		} else {
			setTransferAccountId("");
		}
	}

	/** Lines that only took over the transaction's link take over the new one. */
	function handleGoalLinkChange(next: GoalLink | null) {
		if (goalLink) {
			setSplitLines((lines) =>
				lines.map((line) =>
					line.goalLink === goalLink ? { ...line, goalLink: undefined } : line,
				),
			);
		}
		setGoalLink(next);
	}

	function handleCategoryChange(val: string | null) {
		setCategoryDirty(true);
		if (!val || val === RTA_VALUE) {
			setIsSplit(false);
			setCategoryId(null);
			return;
		}
		if (val === SPLIT_VALUE) {
			if (isTransfer || isReconciled) return;
			setIsSplit(true);
			setCategoryId(null);
			// The link moves to the lines, where each one can be changed.
			const lines =
				splitLines.length === 0
					? [createEmptySplitLine(0), createEmptySplitLine(1)]
					: splitLines;
			setSplitLines(
				goalLink
					? lines.map((line) =>
							line.goalLink === undefined ? { ...line, goalLink } : line,
						)
					: lines,
			);
			return;
		}
		setIsSplit(false);
		setCategoryId(val);
	}

	function toggleSplitEditor() {
		setSplitEditorExpanded(!splitEditorExpanded);
		try {
			globalThis.localStorage?.setItem(
				splitPreferenceKey,
				splitEditorExpanded ? "collapsed" : "expanded",
			);
		} catch {
			// Keep the editor usable when browser storage is unavailable.
		}
	}

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		setValidationError(null);

		if (!accountId) {
			setValidationError("Select an account.");
			return;
		}
		if (!date) {
			setValidationError("Enter a valid date.");
			return;
		}
		if (!evaluatedAmount.valid) {
			setValidationError("Enter a valid outflow or inflow amount expression.");
			return;
		}

		const goalLinkRefusal =
			goals && goalLink && !isSplit
				? goalLinkAmountRefusal(goalLink.goalLinkKind, evaluatedAmount.amount)
				: null;
		if (goalLinkRefusal) {
			setValidationError(`${goalLinkRefusal}.`);
			return;
		}

		if (isTransfer) {
			const hasExistingTransfer = Boolean(transaction?.transferTransactionId);
			if (!transferAccountId && !hasExistingTransfer) {
				setValidationError("Select a destination account for the transfer.");
				return;
			}
			if (transferAccountId && transferAccountId === accountId) {
				setValidationError("Transfer accounts must be different.");
				return;
			}
		}

		if (validateSplitPosting && !splitValidation?.valid) {
			setValidationError(
				splitValidation?.error ?? "Split amounts must match total.",
			);
			return;
		}

		const trimmedPayee = payeeText.trim();
		const exactPayeeMatch = trimmedPayee
			? payees.find((p) => p.name.toLowerCase() === trimmedPayee.toLowerCase())
			: undefined;

		const resolvedPayeeId = isTransfer
			? null
			: (payeeId ?? exactPayeeMatch?.id ?? null);
		const resolvedPayeeName =
			isTransfer || resolvedPayeeId ? undefined : trimmedPayee || undefined;

		if (isEdit && transaction) {
			const transferDestinationUnchanged =
				isEditingTransfer &&
				isTransfer &&
				transferAccountId === resolvedInitialTransferAccountId &&
				accountId === transaction.accountId;

			const payload: UpdateTransactionInput & { transactionId: string } = {
				transactionId: transaction.id,
				memo: memo.trim() || null,
				tagIds,
			};

			if (transaction.entryKind === "normal") {
				const normalizedReviewNote = reviewNote.trim() || null;
				if (normalizedReviewNote !== (transaction.reviewNote ?? null)) {
					payload.reviewNote = normalizedReviewNote;
				}
			}

			if (canToggleHide && isHidden !== transaction.isHidden) {
				payload.isHidden = isHidden;
			}

			if (
				attributionMembers &&
				attributedUserId !== (transaction.attributedUserId ?? null)
			) {
				payload.attributedUserId = attributedUserId;
			}

			if (goals && !isSplit) {
				const saved = goalLinkOf(transaction);
				if (
					goalLink?.goalId !== saved?.goalId ||
					goalLink?.goalLinkKind !== saved?.goalLinkKind
				) {
					payload.goalId = goalLink?.goalId ?? null;
					payload.goalLinkKind = goalLink?.goalLinkKind ?? null;
				}
			}

			if (!isTransfer) {
				payload.payeeId = resolvedPayeeId;
				if (resolvedPayeeName) {
					payload.payeeName = resolvedPayeeName;
				}
			}

			if (!isSplit && !splitTransferParent) {
				if (!transferDestinationUnchanged || categoryDirty) {
					payload.categoryId = categoryDisabledForTransfer ? null : categoryId;
				}
			}

			if (!isReconciled) payload.cleared = cleared;
			if (!postingLocked) {
				payload.accountId = accountId;
				payload.date = date;
				payload.amount = evaluatedAmount.amount;

				if (isTransfer && transferAccountId) {
					if (!transferDestinationUnchanged) {
						payload.transferAccountId = transferAccountId;
					}
				} else if (!isTransfer && transaction.transferTransactionId) {
					payload.transferAccountId = null;
				}

				if (isSplit && splitLinesChanged && splitValidation?.valid) {
					payload.categoryId = null;
					// The server gives a split transaction's link to lines that leave
					// theirs out, so a line showing No Goal says so.
					payload.splits = goals
						? splitValidation.drafts.map((draft) => ({
								goalId: null,
								goalLinkKind: null,
								...draft,
							}))
						: splitValidation.drafts;
				} else if (!isSplit && transaction.splits.length > 0) {
					payload.splits = [];
				}
			}

			updateTransaction.mutate(payload, {
				onSuccess: (saved) => {
					onSaved?.(saved);
				},
				onError: (err) => {
					setValidationError(
						err instanceof Error ? err.message : "Failed to update transaction",
					);
				},
			});
			return;
		}

		const createPayload: CreateTransactionInput = {
			accountId,
			date,
			amount: evaluatedAmount.amount,
			memo: memo.trim() || null,
			cleared,
			tagIds,
			...(isHidden ? { isHidden: true } : {}),
			...(attributionMembers &&
			attributedUserId !== (sourceAccount?.attributedUserId ?? null)
				? { attributedUserId }
				: {}),
			...(goals && !isSplit ? goalLink : null),
		};

		if (isTransfer) {
			createPayload.transferAccountId = transferAccountId;
			createPayload.categoryId = categoryDisabledForTransfer
				? null
				: categoryId;
		} else {
			if (resolvedPayeeId) {
				createPayload.payeeId = resolvedPayeeId;
			} else if (resolvedPayeeName) {
				createPayload.payeeName = resolvedPayeeName;
			}

			if (isSplit && splitValidation?.valid) {
				createPayload.categoryId = null;
				createPayload.splits = splitValidation.drafts;
			} else {
				createPayload.categoryId = categoryId;
			}
		}

		createTransaction.mutate(createPayload, {
			onSuccess: (saved) => {
				onSaved?.(saved);
			},
			onError: (err) => {
				setValidationError(
					err instanceof Error ? err.message : "Failed to create transaction",
				);
			},
		});
	}

	const selectedCategoryLabel = isSplit
		? "Split Transaction"
		: categoryDisabledForTransfer
			? "Category not needed"
			: categoryId
				? (findCategoryName(groups, categoryId) ?? "Unknown Category")
				: UNCATEGORIZED_TRANSACTION_LABELS[budgetMode];

	const selectedAccountLabel =
		accounts.find((a) => a.id === accountId)?.name ?? "Select account";
	const selectedTransferLabel = destinationAccount
		? `Transfer : ${destinationAccount.name}`
		: isEditingTransfer
			? (transaction?.payeeName ?? "Existing transfer (unchanged)")
			: "Select transfer account";

	const showAccountSelect = !defaultAccountId || isEdit;
	const splitHasError = Boolean(
		validateSplitPosting && !splitValidation?.valid,
	);

	return (
		<form
			onSubmit={handleSubmit}
			className="space-y-3 rounded-lg border bg-card p-3 shadow-xs"
			data-testid={isEdit ? "edit-transaction-form" : "create-transaction-form"}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<span className="text-sm font-semibold">
						{isEdit ? "Edit Transaction" : "Add Transaction"}
					</span>
					{isReconciled && (
						<span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
							<Lock className="size-3" />
							Reconciled — amount, date, account, cleared &amp; splits are
							locked
						</span>
					)}
					{splitTransferParent && (
						<span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
							<Lock className="size-3" /> Amount set by parent ·
							<SplitTransferParentLink
								budgetId={budgetId}
								parent={splitTransferParent}
							/>
						</span>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{canToggleHide && (
						<label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium">
							<input
								type="checkbox"
								checked={isHidden}
								onChange={(e) => setIsHidden(e.target.checked)}
								aria-label={TRANSACTION_HIDE_ACTION_LABELS[budgetMode]}
								className="size-3.5 rounded border-input accent-primary"
							/>
							<EyeOff className="size-3.5 text-muted-foreground" />
							{TRANSACTION_HIDE_ACTION_LABELS[budgetMode]}
						</label>
					)}
					<label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium">
						<input
							type="checkbox"
							checked={isTransfer}
							disabled={postingLocked || transferTargets.length === 0}
							onChange={(e) => handleToggleTransfer(e.target.checked)}
							aria-label="Transfer"
							className="size-3.5 rounded border-input accent-primary"
						/>
						<ArrowLeftRight className="size-3.5 text-muted-foreground" />
						Transfer
					</label>
					{!isTransfer && !isReconciled && (
						<Button
							type="button"
							variant={isSplit ? "secondary" : "outline"}
							size="xs"
							onClick={() =>
								handleCategoryChange(isSplit ? RTA_VALUE : SPLIT_VALUE)
							}
						>
							<Split className="size-3" />
							{isSplit ? "Single Category" : "Split"}
						</Button>
					)}
				</div>
			</div>

			{validationError && (
				<Alert variant="destructive">
					<AlertDescription>{validationError}</AlertDescription>
				</Alert>
			)}

			<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
				{showAccountSelect && (
					<div className="space-y-1">
						<Label htmlFor={`${formId}-account`} className="text-xs">
							Account
						</Label>
						<Select
							value={accountId || NO_ACCOUNT_VALUE}
							onValueChange={(val) => {
								if (!val || val === NO_ACCOUNT_VALUE) return;
								setAccountId(val);
								if (!isEdit && !attributionDirty) {
									const acct = accounts.find((a) => a.id === val);
									setAttributedUserId(acct?.attributedUserId ?? null);
								}
								if (transferAccountId === val) {
									setTransferAccountId("");
								}
							}}
							disabled={postingLocked}
						>
							<SelectTrigger
								id={`${formId}-account`}
								className="w-full"
								aria-label="Account"
							>
								<SelectValue>{selectedAccountLabel}</SelectValue>
							</SelectTrigger>
							<SelectContent>
								{accounts
									.filter((a) => !a.closed || a.id === accountId)
									.map((acc) => (
										<SelectItem key={acc.id} value={acc.id}>
											{acc.name}
											{acc.closed ? " (Closed)" : ""}
										</SelectItem>
									))}
							</SelectContent>
						</Select>
					</div>
				)}

				<div className="space-y-1">
					<Label htmlFor={`${formId}-date`} className="text-xs">
						Date
					</Label>
					<Input
						id={`${formId}-date`}
						type="date"
						value={date}
						onChange={(e) => setDate(e.target.value)}
						disabled={postingLocked}
						required
					/>
				</div>

				<div className="space-y-1 lg:col-span-2">
					{isTransfer ? (
						<>
							<Label htmlFor={`${formId}-transfer`} className="text-xs">
								Transfer To / From
							</Label>
							<Select
								value={transferAccountId || NO_ACCOUNT_VALUE}
								onValueChange={(val) => {
									if (!val || val === NO_ACCOUNT_VALUE) {
										setTransferAccountId("");
										return;
									}
									setTransferAccountId(val);
									const dest = accounts.find((a) => a.id === val);
									if (
										sourceAccount &&
										dest &&
										sourceAccount.onBudget === dest.onBudget
									) {
										setCategoryId(null);
									}
								}}
								disabled={postingLocked}
							>
								<SelectTrigger
									id={`${formId}-transfer`}
									className="w-full"
									aria-label="Transfer account"
								>
									<SelectValue>{selectedTransferLabel}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{transferTargets.map((acc) => (
										<SelectItem key={acc.id} value={acc.id}>
											Transfer : {acc.name}
											{acc.onBudget
												? ""
												: ` (${accountClassificationLabel(acc)})`}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</>
					) : (
						<div ref={payeeContainerRef} className="relative space-y-1">
							<Label htmlFor={`${formId}-payee`} className="text-xs">
								Payee
							</Label>
							<Input
								id={`${formId}-payee`}
								type="text"
								role="combobox"
								aria-expanded={payeeMenuOpen}
								aria-autocomplete="list"
								placeholder="Payee or transfer..."
								value={payeeText}
								onFocus={() => setPayeeMenuOpen(true)}
								onChange={(e) => {
									const next = e.target.value;
									setPayeeText(next);
									setPayeeId(null);
									setPayeeMenuOpen(true);
								}}
							/>
							{payeeMenuOpen &&
								(filteredPayees.length > 0 ||
									(!isReconciled && filteredTransferTargets.length > 0)) && (
									<div
										role="listbox"
										aria-label="Payee suggestions"
										className="absolute top-full right-0 left-0 z-40 mt-1 max-h-56 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
									>
										{!isReconciled && filteredTransferTargets.length > 0 && (
											<div className="mb-1">
												<div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
													Transfers
												</div>
												{filteredTransferTargets.map((acc) => (
													<button
														key={acc.id}
														type="button"
														role="option"
														aria-selected={false}
														className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
														onMouseDown={(ev) => ev.preventDefault()}
														onClick={() => handleSelectTransferTarget(acc)}
													>
														<ArrowLeftRight className="size-3.5 text-muted-foreground" />
														<span>Transfer : {acc.name}</span>
														{!acc.onBudget && (
															<span className="ml-auto text-xs text-muted-foreground">
																{accountClassificationLabel(acc)}
															</span>
														)}
													</button>
												))}
											</div>
										)}
										{filteredPayees.length > 0 && (
											<div>
												<div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
													Saved Payees
												</div>
												{filteredPayees.map((p) => {
													const autofill = autofillCategoryId(p);
													const autoCat = autofill
														? findCategoryName(groups, autofill)
														: null;
													return (
														<button
															key={p.id}
															type="button"
															role="option"
															aria-selected={payeeId === p.id}
															className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
															onMouseDown={(ev) => ev.preventDefault()}
															onClick={() => handleSelectPayee(p)}
														>
															<span className="truncate">{p.name}</span>
															{autoCat && (
																<span className="shrink-0 text-xs text-muted-foreground">
																	{autoCat}
																</span>
															)}
														</button>
													);
												})}
											</div>
										)}
									</div>
								)}
						</div>
					)}
					{isEdit && transaction?.originalStatement && (
						<div
							className="rounded-md border border-dashed bg-muted/40 px-2.5 py-1.5 text-xs"
							data-testid="original-statement-readonly"
						>
							<span className="font-medium text-muted-foreground">
								Original Statement:{" "}
							</span>
							<span className="break-all text-foreground">
								{transaction.originalStatement}
							</span>
						</div>
					)}
				</div>

				<div className="space-y-1 lg:col-span-2">
					<Label htmlFor={`${formId}-category`} className="text-xs">
						Category
					</Label>
					<Select
						value={
							isSplit
								? SPLIT_VALUE
								: categoryDisabledForTransfer
									? RTA_VALUE
									: (categoryId ?? RTA_VALUE)
						}
						onValueChange={handleCategoryChange}
						disabled={
							Boolean(splitTransferParent) ||
							categoryDisabledForTransfer ||
							(isReconciled && isSplit)
						}
					>
						<SelectTrigger
							id={`${formId}-category`}
							className="w-full"
							aria-label="Category"
						>
							<SelectValue>{selectedCategoryLabel}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={RTA_VALUE}>
								{UNCATEGORIZED_TRANSACTION_LABELS[budgetMode]}
							</SelectItem>
							{!isTransfer && !isReconciled && (
								<SelectItem value={SPLIT_VALUE}>Split Transaction</SelectItem>
							)}
							{groups
								.filter((g) => !g.isHidden)
								.map((group) => (
									<SelectGroup key={group.id}>
										<SelectLabel>{group.name}</SelectLabel>
										{group.categories
											.filter((c) => !c.isHidden || c.id === categoryId)
											.map((cat) => (
												<SelectItem key={cat.id} value={cat.id}>
													{cat.name}
												</SelectItem>
											))}
									</SelectGroup>
								))}
						</SelectContent>
					</Select>
				</div>
			</div>

			<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
				<div className="space-y-1 lg:col-span-2">
					<Label htmlFor={`${formId}-memo`} className="text-xs">
						Memo
					</Label>
					<Input
						id={`${formId}-memo`}
						type="text"
						placeholder="Optional memo..."
						value={memo}
						onChange={(e) => setMemo(e.target.value)}
					/>
				</div>

				<div className="space-y-1">
					<Label htmlFor={`${formId}-outflow`} className="text-xs">
						Outflow ({currency})
					</Label>
					<Input
						id={`${formId}-outflow`}
						type="text"
						inputMode="decimal"
						placeholder="0.00"
						value={outflow}
						disabled={postingLocked}
						onChange={(e) => {
							setOutflow(e.target.value);
							if (e.target.value) setInflow("");
						}}
						className="font-mono text-right"
					/>
				</div>

				<div className="space-y-1">
					<Label htmlFor={`${formId}-inflow`} className="text-xs">
						Inflow ({currency})
					</Label>
					<Input
						id={`${formId}-inflow`}
						type="text"
						inputMode="decimal"
						placeholder="0.00"
						value={inflow}
						disabled={postingLocked}
						onChange={(e) => {
							setInflow(e.target.value);
							if (e.target.value) setOutflow("");
						}}
						className="font-mono text-right"
					/>
				</div>

				<div className="space-y-1">
					<Label htmlFor={`${formId}-tags`} className="text-xs">
						Tags
					</Label>
					<TagPicker
						id={`${formId}-tags`}
						tags={budgetTags}
						selectedIds={tagIds}
						selectedTags={transaction?.tags}
						onChange={setTagIds}
						ariaLabel="Transaction tags"
						placeholder="Add tags"
					/>
				</div>

				{attributionMembers && (
					<div className="space-y-1">
						<Label htmlFor={`${formId}-attribution`} className="text-xs">
							Member Attribution
						</Label>
						<MemberAttributionSelect
							id={`${formId}-attribution`}
							className="w-full"
							members={attributionMembers}
							value={attributedUserId}
							onChange={(next) => {
								setAttributionDirty(true);
								setAttributedUserId(next ?? null);
							}}
						/>
					</div>
				)}

				{goals && !isSplit && (
					<div className="space-y-1">
						<Label htmlFor={`${formId}-goal`} className="text-xs">
							Goal
						</Label>
						<GoalLinkSelect
							id={`${formId}-goal`}
							ariaLabel="Goal"
							className="w-full"
							goals={goals}
							value={goalLink}
							amount={evaluatedAmount.amount}
							onChange={handleGoalLinkChange}
						/>
					</div>
				)}

				<div className="flex flex-col justify-end space-y-1">
					<Button
						type="button"
						variant={cleared ? "secondary" : "outline"}
						size="default"
						disabled={isReconciled}
						onClick={() => setCleared((prev) => !prev)}
						aria-pressed={cleared}
						className="w-full"
					>
						<CheckCircle2
							className={cn(
								"size-4",
								cleared
									? "text-emerald-600 dark:text-emerald-400"
									: "text-muted-foreground",
							)}
						/>
						{cleared ? "Cleared" : "Uncleared"}
					</Button>
				</div>
			</div>

			{isEdit && transaction?.entryKind === "normal" && (
				<div className="space-y-1">
					<Label htmlFor={`${formId}-review-note`} className="text-xs">
						Review Note
					</Label>
					<Input
						id={`${formId}-review-note`}
						type="text"
						placeholder="Optional review note..."
						value={reviewNote}
						onChange={(e) => setReviewNote(e.target.value)}
					/>
				</div>
			)}

			{evaluatedAmount.isExpression && evaluatedAmount.valid && (
				<p className="text-xs text-muted-foreground">
					Evaluated amount:{" "}
					<span className="font-mono font-medium text-foreground">
						{formatCurrency(evaluatedAmount.amount, currency)}
					</span>
				</p>
			)}

			{isSplit && splitValidation && (
				<div className="space-y-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						aria-expanded={splitEditorExpanded}
						onClick={toggleSplitEditor}
					>
						{splitEditorExpanded ? "Hide split lines" : "Show split lines"}
					</Button>
					{splitEditorExpanded ? (
						<SplitEditor
							validation={splitValidation}
							showValidationError={splitHasError}
							parentAmount={evaluatedAmount.amount}
							currency={currency}
							groups={groups}
							tags={budgetTags}
							attributionMembers={attributionMembers}
							goals={goals}
							payees={payees}
							accounts={accounts}
							source={sourceAccount}
							budgetMode={budgetMode}
							lines={splitLines}
							onChange={setSplitLines}
							disabled={isReconciled}
						/>
					) : (
						splitHasError && (
							<p role="alert" className="text-xs font-medium text-destructive">
								{splitValidation.error}
							</p>
						)
					)}
				</div>
			)}

			<div className="flex items-center justify-end gap-2 pt-1">
				<Button type="button" variant="outline" size="sm" onClick={onCancel}>
					Cancel
				</Button>
				<Button
					type="submit"
					size="sm"
					disabled={isPending || !evaluatedAmount.valid || splitHasError}
				>
					{isPending
						? "Saving..."
						: isEdit
							? "Save Changes"
							: "Save Transaction"}
				</Button>
			</div>
		</form>
	);
}
