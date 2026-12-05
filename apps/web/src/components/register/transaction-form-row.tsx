import {
	ArrowLeftRight,
	CheckCircle2,
	EyeOff,
	Flag,
	Lock,
	Split,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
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
import type { GridGroup } from "@/lib/contracts/budget";
import {
	type BudgetMode,
	type FlagColor,
	type Minor,
	TRANSACTION_HIDE_ACTION_LABELS,
} from "@/lib/contracts/common";
import type {
	AccountSummary,
	CreateTransactionInput,
	PayeeSummary,
	TransactionDto,
	UpdateTransactionInput,
} from "@/lib/contracts/ledger";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import { usePayees } from "@/lib/hooks/use-payees";
import {
	useCreateTransaction,
	useUpdateTransaction,
} from "@/lib/hooks/use-transactions";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import {
	FLAG_OPTIONS,
	findCategoryName,
	getFlagOption,
	getTodayDay,
} from "./register-constants";
import {
	createEmptySplitLine,
	SplitEditor,
	type SplitLineState,
	validateSplitLines,
} from "./split-editor";

const RTA_VALUE = "__rta__";
const SPLIT_VALUE = "__split__";
const FLAG_NONE_VALUE = "__none__";
const NO_ACCOUNT_VALUE = "__none__";

interface TransactionFormRowProps {
	budgetId: string;
	budgetMode?: BudgetMode;
	accounts: AccountSummary[];
	groups: GridGroup[];
	currency: string;
	defaultAccountId?: string;
	initialTransferAccountId?: string;
	mode: "create" | "edit";
	transaction?: TransactionDto;
	onCancel: () => void;
	onSaved?: () => void;
}

function initialSplitsFromTransaction(
	tx: TransactionDto | undefined,
	currency: string,
): SplitLineState[] {
	if (!tx || tx.splits.length === 0) {
		return [createEmptySplitLine(0), createEmptySplitLine(1)];
	}
	return tx.splits.map((s) => ({
		id: s.id,
		categoryId: s.categoryId,
		memo: s.memo ?? "",
		outflow:
			s.amount < 0 ? formatMinorForInput(Math.abs(s.amount), currency) : "",
		inflow: s.amount > 0 ? formatMinorForInput(s.amount, currency) : "",
	}));
}

export function TransactionFormRow({
	budgetId,
	budgetMode = "zero_based",
	accounts,
	groups,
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
	const [splitLines, setSplitLines] = useState<SplitLineState[]>(() =>
		initialSplitsFromTransaction(transaction, currency),
	);
	const [memo, setMemo] = useState(transaction?.memo ?? "");
	const [reviewNote, setReviewNote] = useState(transaction?.reviewNote ?? "");
	const [isHidden, setIsHidden] = useState(transaction?.isHidden ?? false);
	const [outflow, setOutflow] = useState(() =>
		transaction && transaction.amount < 0
			? formatMinorForInput(Math.abs(transaction.amount), currency)
			: "",
	);
	const [inflow, setInflow] = useState(() =>
		transaction && transaction.amount > 0
			? formatMinorForInput(transaction.amount, currency)
			: "",
	);
	const [cleared, setCleared] = useState(transaction?.cleared ?? false);
	const [flagColor, setFlagColor] = useState<FlagColor | null>(
		transaction?.flagColor ?? null,
	);
	const [validationError, setValidationError] = useState<string | null>(null);

	const payeeContainerRef = useRef<HTMLDivElement>(null);

	const { data: payees = [] } = usePayees(budgetId);
	const createTransaction = useCreateTransaction(budgetId);
	const updateTransaction = useUpdateTransaction(budgetId);

	const isPending = createTransaction.isPending || updateTransaction.isPending;

	useEffect(() => {
		if (!accountId && openAccounts.length > 0) {
			setAccountId(defaultAccountId ?? openAccounts[0].id);
		}
	}, [accountId, defaultAccountId, openAccounts]);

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
		return sourceAccount.onBudget === destinationAccount.onBudget;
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

	const splitValidation = useMemo(
		() =>
			isSplit
				? validateSplitLines(splitLines, evaluatedAmount.amount, currency)
				: null,
		[isSplit, splitLines, evaluatedAmount.amount, currency],
	);

	const filteredPayees = useMemo(() => {
		const term = payeeText.trim().toLowerCase();
		if (!term) return payees.slice(0, 12);
		return payees
			.filter((p) => p.name.toLowerCase().includes(term))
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

		// Auto-fill category from payee.autoCategoryId when category is currently empty
		if (selected.autoCategoryId && !categoryId && !isSplit) {
			setCategoryId(selected.autoCategoryId);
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
			if (splitLines.length === 0) {
				setSplitLines([createEmptySplitLine(0), createEmptySplitLine(1)]);
			}
			return;
		}
		setIsSplit(false);
		setCategoryId(val);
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

		if (isSplit && !isReconciled) {
			const result = validateSplitLines(
				splitLines,
				evaluatedAmount.amount,
				currency,
			);
			if (!result.valid) {
				setValidationError(result.error ?? "Split amounts must match total.");
				return;
			}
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
				flagColor,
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

			if (!isTransfer) {
				payload.payeeId = resolvedPayeeId;
				if (resolvedPayeeName) {
					payload.payeeName = resolvedPayeeName;
				}
			}

			if (!isSplit) {
				if (!transferDestinationUnchanged || categoryDirty) {
					payload.categoryId = categoryDisabledForTransfer ? null : categoryId;
				}
			}

			if (!isReconciled) {
				payload.accountId = accountId;
				payload.date = date;
				payload.amount = evaluatedAmount.amount;
				payload.cleared = cleared;

				if (isTransfer && transferAccountId) {
					if (!transferDestinationUnchanged) {
						payload.transferAccountId = transferAccountId;
					}
				} else if (!isTransfer && transaction.transferTransactionId) {
					payload.transferAccountId = null;
				}

				if (isSplit && splitValidation?.valid) {
					payload.categoryId = null;
					payload.splits = splitValidation.drafts;
				} else if (!isSplit && transaction.splits.length > 0) {
					payload.splits = [];
				}
			}

			updateTransaction.mutate(payload, {
				onSuccess: () => {
					onSaved?.();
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
			reviewStatus: "reviewed",
			flagColor,
			...(isHidden ? { isHidden: true } : {}),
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
			onSuccess: () => {
				onSaved?.();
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
				: "Ready to Assign";

	const selectedAccountLabel =
		accounts.find((a) => a.id === accountId)?.name ?? "Select account";
	const selectedTransferLabel = destinationAccount
		? `Transfer : ${destinationAccount.name}`
		: isEditingTransfer
			? (transaction?.payeeName ?? "Existing transfer (unchanged)")
			: "Select transfer account";
	const selectedFlag = getFlagOption(flagColor);

	const showAccountSelect = !defaultAccountId || isEdit;
	const splitHasError = Boolean(
		isSplit && !isReconciled && !splitValidation?.valid,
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
				</div>

				<div className="flex items-center gap-2">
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
							disabled={isReconciled || transferTargets.length === 0}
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
								if (transferAccountId === val) {
									setTransferAccountId("");
								}
							}}
							disabled={isReconciled}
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
						disabled={isReconciled}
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
								disabled={isReconciled}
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
											{acc.onBudget ? "" : " (Tracking)"}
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
																Tracking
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
													const autoCat = p.autoCategoryId
														? findCategoryName(groups, p.autoCategoryId)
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
						disabled={categoryDisabledForTransfer || (isReconciled && isSplit)}
					>
						<SelectTrigger
							id={`${formId}-category`}
							className="w-full"
							aria-label="Category"
						>
							<SelectValue>{selectedCategoryLabel}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={RTA_VALUE}>Ready to Assign</SelectItem>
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
						disabled={isReconciled}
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
						disabled={isReconciled}
						onChange={(e) => {
							setInflow(e.target.value);
							if (e.target.value) setOutflow("");
						}}
						className="font-mono text-right"
					/>
				</div>

				<div className="space-y-1">
					<Label htmlFor={`${formId}-flag`} className="text-xs">
						Flag
					</Label>
					<Select
						value={flagColor ?? FLAG_NONE_VALUE}
						onValueChange={(val) =>
							setFlagColor(
								!val || val === FLAG_NONE_VALUE ? null : (val as FlagColor),
							)
						}
					>
						<SelectTrigger
							id={`${formId}-flag`}
							className="w-full"
							aria-label="Flag color"
						>
							<SelectValue>
								{selectedFlag ? (
									<span className="inline-flex items-center gap-1.5">
										<span
											className={cn(
												"size-2.5 rounded-full",
												selectedFlag.dotClass,
											)}
										/>
										{selectedFlag.label}
									</span>
								) : (
									"No Flag"
								)}
							</SelectValue>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={FLAG_NONE_VALUE}>No Flag</SelectItem>
							{FLAG_OPTIONS.map((opt) => (
								<SelectItem key={opt.value} value={opt.value}>
									<Flag className={cn("size-3.5", opt.textClass)} />
									{opt.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>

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

			{isSplit && (
				<SplitEditor
					parentAmount={evaluatedAmount.amount}
					currency={currency}
					groups={groups}
					lines={splitLines}
					onChange={setSplitLines}
					disabled={isReconciled}
				/>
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
