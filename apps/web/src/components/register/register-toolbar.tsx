import {
	AlertCircle,
	ArrowRightLeft,
	Check,
	CheckCircle2,
	Circle,
	Copy,
	Eye,
	EyeOff,
	Folder,
	Paperclip,
	Pencil,
	Search,
	Tag,
	Trash2,
	Users,
	X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { BulkGoalLinkMenu } from "@/components/goals/goal-link-controls";
import {
	MemberAttributionFilterSelect,
	MemberAttributionGroupButton,
} from "@/components/member-attribution-controls";
import { TagLabel } from "@/components/tags/tag-label";
import { TagPicker } from "@/components/tags/tag-picker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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
	type BudgetMode,
	canDuplicateEntryKind,
	canMoveEntryKind,
	type Day,
	DUPLICATE_ENTRY_KIND_FORBIDDEN,
	isMoveDestination,
	MAX_BULK_TRANSACTION_IDS,
	REVIEW_STATUS_LABELS,
	TAG_FILTER_MODE_LABELS,
	TAG_FILTER_MODES,
	type TagFilterMode,
	TRANSACTION_HIDE_ACTION_LABELS,
	TRANSACTION_UNHIDE_ACTION_LABELS,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import type { LinkableGoal } from "@/lib/contracts/goals";
import type {
	AccountSummary,
	BulkTransactionInput,
	TagSummary,
	TransactionDto,
} from "@/lib/contracts/ledger";
import { useAmountEditsLocked } from "@/lib/hide-amounts";
import { useBulkTransactionAction } from "@/lib/hooks/use-transactions";
import { DeleteTransactionsDialog } from "./delete-transactions-dialog";
import { EditMemosDialog } from "./edit-memos-dialog";
import { MoveTransactionsDialog } from "./move-transactions-dialog";
import { findCategoryName } from "./register-constants";

export type QuickFilterPill =
	"all" | "uncleared" | "needs_review" | "reconciled";

export interface RegisterFilterState {
	search: string;
	pill: QuickFilterPill;
	categoryId: string;
	accountId: string;
	startDate: Day | "";
	endDate: Day | "";
	tagIds: string[];
	tagFilterMode: TagFilterMode;
	/** Keeps only rows that have at least one Attachment. */
	hasAttachments: boolean;
	/** A member's user ID, `shared`, or empty for every row (Member Attribution). */
	attributedUserId?: string;
	/** Groups visible Register rows under Member Attribution headings. */
	groupByAttribution?: boolean;
}

const ALL_VALUE = "__all__";

interface RegisterToolbarProps {
	budgetId: string;
	currency: string;
	budgetMode?: BudgetMode;
	filters: RegisterFilterState;
	onFiltersChange: (next: RegisterFilterState) => void;
	accounts: AccountSummary[];
	groups: GridGroup[];
	tags: TagSummary[];
	/** The Budget's members, when Member Attribution chrome is on. */
	attributionMembers?: readonly MemberAvatarDto[];
	/** The Budget's Goals; only a Forecast Mode Budget has any to link. */
	goals?: readonly LinkableGoal[];
	showAccountFilter: boolean;
	selectedTransactions: TransactionDto[];
	onClearSelection: () => void;
	readOnly?: boolean;
}

const PILLS: ReadonlyArray<{ id: QuickFilterPill; label: string }> = [
	{ id: "all", label: "All" },
	{ id: "uncleared", label: "Uncleared" },
	{ id: "needs_review", label: REVIEW_STATUS_LABELS.needs_review },
	{ id: "reconciled", label: "Reconciled" },
];

export function RegisterToolbar({
	budgetId,
	currency,
	budgetMode = "zero_based",
	filters,
	onFiltersChange,
	accounts,
	groups,
	tags,
	attributionMembers,
	goals,
	showAccountFilter,
	selectedTransactions,
	onClearSelection,
	readOnly = false,
}: RegisterToolbarProps) {
	const [bulkError, setBulkError] = useState<string | null>(null);
	const [deleteSelection, setDeleteSelection] = useState<
		TransactionDto[] | null
	>(null);
	const [memoSelection, setMemoSelection] = useState<string[] | null>(null);
	const [moveSelection, setMoveSelection] = useState<string[] | null>(null);
	const amountEditsLocked = useAmountEditsLocked(readOnly);
	const bulkAction = useBulkTransactionAction(budgetId);
	const selectedIds = selectedTransactions.map((t) => t.id);
	const duplicateUnavailableReason =
		selectedIds.length > MAX_BULK_TRANSACTION_IDS
			? `Select at most ${MAX_BULK_TRANSACTION_IDS} transactions to duplicate.`
			: selectedTransactions.some((tx) => !canDuplicateEntryKind(tx.entryKind))
				? DUPLICATE_ENTRY_KIND_FORBIDDEN
				: null;
	const duplicateLocked =
		amountEditsLocked || duplicateUnavailableReason !== null;

	const sourceAccountIds = new Set(
		selectedTransactions.map((tx) => tx.accountId),
	);
	const moveDestinations =
		selectedIds.length > 0
			? accounts.filter((account) =>
					isMoveDestination(account, sourceAccountIds),
				)
			: [];
	const moveLocked =
		amountEditsLocked ||
		moveDestinations.length === 0 ||
		selectedIds.length > MAX_BULK_TRANSACTION_IDS ||
		selectedTransactions.some((tx) => !canMoveEntryKind(tx.entryKind));
	const currentSelection = new Set(selectedIds);
	function selectionIsCurrent(snapshot: string[]) {
		return (
			snapshot.length === currentSelection.size &&
			snapshot.every((id) => currentSelection.has(id))
		);
	}
	if (moveSelection && (moveLocked || !selectionIsCurrent(moveSelection))) {
		setMoveSelection(null);
		setBulkError(null);
	}
	if (amountEditsLocked && deleteSelection) setDeleteSelection(null);
	if (memoSelection && (readOnly || !selectionIsCurrent(memoSelection))) {
		setMemoSelection(null);
	}

	const activeTags = useMemo(() => tags.filter((t) => !t.isArchived), [tags]);

	const removableTags = useMemo(() => {
		const presentIds = new Set<string>();
		for (const tx of selectedTransactions) {
			for (const t of tx.tags) presentIds.add(t.id);
			for (const s of tx.splits) {
				for (const t of s.tags) presentIds.add(t.id);
			}
		}
		if (presentIds.size === 0) return activeTags;
		return tags.filter((t) => presentIds.has(t.id));
	}, [selectedTransactions, tags, activeTags]);

	const hasActiveFilters =
		filters.search.trim().length > 0 ||
		filters.pill !== "all" ||
		Boolean(filters.categoryId) ||
		(showAccountFilter && Boolean(filters.accountId)) ||
		Boolean(filters.startDate) ||
		Boolean(filters.endDate) ||
		filters.tagIds.length > 0 ||
		filters.hasAttachments ||
		Boolean(filters.attributedUserId);

	function patchFilters(patch: Partial<RegisterFilterState>) {
		onFiltersChange({ ...filters, ...patch });
	}

	function resetFilters() {
		onFiltersChange({
			search: "",
			pill: "all",
			categoryId: "",
			accountId: "",
			startDate: "",
			endDate: "",
			tagIds: [],
			tagFilterMode: "any",
			hasAttachments: false,
			attributedUserId: "",
			groupByAttribution: filters.groupByAttribution,
		});
	}

	function closeBulkDialogs() {
		setDeleteSelection(null);
		setMemoSelection(null);
		setMoveSelection(null);
	}

	function runBulk(input: BulkTransactionInput) {
		if (
			readOnly ||
			(amountEditsLocked && input.action === "delete") ||
			(duplicateLocked && input.action === "duplicate") ||
			(moveLocked && input.action === "move_to_account")
		)
			return;
		setBulkError(null);
		bulkAction.mutate(input, {
			onSuccess: () => {
				closeBulkDialogs();
				onClearSelection();
			},
			onError: (err) => {
				if (input.action !== "move_to_account") closeBulkDialogs();
				setBulkError(err instanceof Error ? err.message : "Bulk action failed");
			},
		});
	}

	const selectedCategoryLabel = filters.categoryId
		? (findCategoryName(groups, filters.categoryId) ?? "All Categories")
		: "All Categories";

	const selectedAccountLabel = filters.accountId
		? (accounts.find((a) => a.id === filters.accountId)?.name ?? "All Accounts")
		: "All Accounts";

	return (
		<div className="space-y-2.5">
			<div className="flex flex-wrap items-center gap-2">
				<div className="relative min-w-52 flex-1">
					<Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
					<Input
						type="search"
						aria-label="Search transactions"
						placeholder="Search payee, original statement, memo, category, account..."
						value={filters.search}
						onChange={(e) => patchFilters({ search: e.target.value })}
						className="pl-8"
					/>
				</div>

				<fieldset
					className="flex flex-wrap items-center gap-1 border-0 p-0"
					aria-label="Quick status filters"
				>
					{PILLS.map((pill) => (
						<Button
							key={pill.id}
							type="button"
							size="sm"
							variant={filters.pill === pill.id ? "default" : "outline"}
							aria-pressed={filters.pill === pill.id}
							onClick={() => patchFilters({ pill: pill.id })}
						>
							{pill.label}
						</Button>
					))}
				</fieldset>
			</div>

			<div className="flex flex-wrap items-center gap-2">
				{showAccountFilter && (
					<Select
						value={filters.accountId || ALL_VALUE}
						onValueChange={(val) =>
							patchFilters({ accountId: !val || val === ALL_VALUE ? "" : val })
						}
					>
						<SelectTrigger className="w-44" aria-label="Filter by account">
							<SelectValue>{selectedAccountLabel}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={ALL_VALUE}>All Accounts</SelectItem>
							{accounts.map((acc) => (
								<SelectItem key={acc.id} value={acc.id}>
									{acc.name}
									{acc.closed ? " (Closed)" : ""}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				)}

				<Select
					value={filters.categoryId || ALL_VALUE}
					onValueChange={(val) =>
						patchFilters({ categoryId: !val || val === ALL_VALUE ? "" : val })
					}
				>
					<SelectTrigger className="w-48" aria-label="Filter by category">
						<SelectValue>{selectedCategoryLabel}</SelectValue>
					</SelectTrigger>
					<SelectContent>
						<SelectItem value={ALL_VALUE}>All Categories</SelectItem>
						{groups.map((group) => (
							<SelectGroup key={group.id}>
								<SelectLabel>{group.name}</SelectLabel>
								{group.categories.map((cat) => (
									<SelectItem key={cat.id} value={cat.id}>
										{cat.name}
									</SelectItem>
								))}
							</SelectGroup>
						))}
					</SelectContent>
				</Select>

				<div className="flex items-center gap-1.5">
					<Input
						type="date"
						aria-label="Filter start date"
						value={filters.startDate}
						onChange={(e) => patchFilters({ startDate: e.target.value })}
						className="w-36"
					/>
					<span className="text-xs text-muted-foreground">to</span>
					<Input
						type="date"
						aria-label="Filter end date"
						value={filters.endDate}
						onChange={(e) => patchFilters({ endDate: e.target.value })}
						className="w-36"
					/>
				</div>

				<div className="flex flex-wrap items-center gap-1.5">
					<TagPicker
						tags={tags}
						selectedIds={filters.tagIds}
						onChange={(nextTagIds) => patchFilters({ tagIds: nextTagIds })}
						ariaLabel="Filter by tags"
						placeholder="Filter by tags"
						includeArchivedInMenu
					/>

					{filters.tagIds.length > 0 && (
						<Select
							value={filters.tagFilterMode}
							onValueChange={(val) => {
								if (val) patchFilters({ tagFilterMode: val as TagFilterMode });
							}}
						>
							<SelectTrigger className="w-28" aria-label="Tag filter mode">
								<SelectValue>
									{TAG_FILTER_MODE_LABELS[filters.tagFilterMode]}
								</SelectValue>
							</SelectTrigger>
							<SelectContent>
								{TAG_FILTER_MODES.map((mode) => (
									<SelectItem key={mode} value={mode}>
										{TAG_FILTER_MODE_LABELS[mode]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}
				</div>

				{attributionMembers && (
					<>
						<MemberAttributionFilterSelect
							ariaLabel="Member Attribution"
							members={attributionMembers}
							value={filters.attributedUserId ?? ""}
							onChange={(attributedUserId) =>
								patchFilters({ attributedUserId })
							}
						/>
						<MemberAttributionGroupButton
							ariaLabel="Group transactions by Member Attribution"
							active={Boolean(filters.groupByAttribution)}
							onToggle={() =>
								patchFilters({
									groupByAttribution: !filters.groupByAttribution,
								})
							}
						/>
					</>
				)}

				<Button
					type="button"
					size="sm"
					variant={filters.hasAttachments ? "default" : "outline"}
					aria-pressed={filters.hasAttachments}
					onClick={() =>
						patchFilters({ hasAttachments: !filters.hasAttachments })
					}
				>
					<Paperclip className="size-3.5" />
					Has Attachments
				</Button>

				{hasActiveFilters && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={resetFilters}
					>
						<X className="size-3.5" />
						Clear filters
					</Button>
				)}
			</div>

			{bulkError && !moveSelection && (
				<Alert variant="destructive" data-testid="bulk-action-error">
					<AlertCircle className="size-4" />
					<AlertTitle>Action could not be completed</AlertTitle>
					<AlertDescription className="flex items-center justify-between gap-2">
						<span>{bulkError}</span>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							onClick={() => setBulkError(null)}
						>
							Dismiss
						</Button>
					</AlertDescription>
				</Alert>
			)}

			{!readOnly && selectedIds.length > 0 && (
				<div
					className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2"
					data-testid="bulk-action-bar"
				>
					<span className="text-sm font-medium">
						{selectedIds.length} selected
					</span>

					<div className="mx-1 h-4 w-px bg-border" />

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={bulkAction.isPending}
						onClick={() => setMemoSelection(selectedIds)}
					>
						<Pencil className="size-3.5" />
						Edit Memo
					</Button>

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={bulkAction.isPending}
						onClick={() =>
							runBulk({
								transactionIds: selectedIds,
								action: "set_review_status",
								reviewStatus: "reviewed",
							})
						}
					>
						<Check className="size-3.5" />
						Mark Reviewed
					</Button>

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={bulkAction.isPending}
						onClick={() =>
							runBulk({
								transactionIds: selectedIds,
								action: "set_review_status",
								reviewStatus: "needs_review",
							})
						}
					>
						<Eye className="size-3.5" />
						{REVIEW_STATUS_LABELS.needs_review}
					</Button>

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={bulkAction.isPending}
						onClick={() =>
							runBulk({
								transactionIds: selectedIds,
								action: "set_cleared",
								cleared: true,
							})
						}
					>
						<CheckCircle2 className="size-3.5" />
						Clear
					</Button>

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={bulkAction.isPending}
						onClick={() =>
							runBulk({
								transactionIds: selectedIds,
								action: "set_cleared",
								cleared: false,
							})
						}
					>
						<Circle className="size-3.5" />
						Unclear
					</Button>

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={bulkAction.isPending}
						onClick={() =>
							runBulk({
								transactionIds: selectedIds,
								action: "set_hidden",
								isHidden: true,
							})
						}
					>
						<EyeOff className="size-3.5" />
						{TRANSACTION_HIDE_ACTION_LABELS[budgetMode]}
					</Button>

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={bulkAction.isPending}
						onClick={() =>
							runBulk({
								transactionIds: selectedIds,
								action: "set_hidden",
								isHidden: false,
							})
						}
					>
						<Eye className="size-3.5" />
						{TRANSACTION_UNHIDE_ACTION_LABELS[budgetMode]}
					</Button>

					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={bulkAction.isPending}
								/>
							}
						>
							<Folder className="size-3.5" />
							Categorize
						</DropdownMenuTrigger>
						<DropdownMenuContent className="max-h-72 w-56">
							<DropdownMenuItem
								onClick={() =>
									runBulk({
										transactionIds: selectedIds,
										action: "set_category",
										categoryId: null,
									})
								}
							>
								{UNCATEGORIZED_TRANSACTION_LABELS[budgetMode]}
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							{groups
								.filter((g) => !g.isHidden)
								.map((group) => (
									<DropdownMenuGroup key={group.id}>
										<DropdownMenuLabel>{group.name}</DropdownMenuLabel>
										{group.categories
											.filter((c) => !c.isHidden)
											.map((cat) => (
												<DropdownMenuItem
													key={cat.id}
													onClick={() =>
														runBulk({
															transactionIds: selectedIds,
															action: "set_category",
															categoryId: cat.id,
														})
													}
												>
													{cat.name}
												</DropdownMenuItem>
											))}
									</DropdownMenuGroup>
								))}
						</DropdownMenuContent>
					</DropdownMenu>

					{attributionMembers && (
						<DropdownMenu>
							<DropdownMenuTrigger
								render={
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={bulkAction.isPending}
									/>
								}
							>
								<Users className="size-3.5" />
								Set Attribution
							</DropdownMenuTrigger>
							<DropdownMenuContent className="max-h-72 w-48">
								<DropdownMenuItem
									onClick={() =>
										runBulk({
											transactionIds: selectedIds,
											action: "set_attribution",
											attributedUserId: null,
										})
									}
								>
									Shared
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								{attributionMembers.map((member) => (
									<DropdownMenuItem
										key={member.userId}
										onClick={() =>
											runBulk({
												transactionIds: selectedIds,
												action: "set_attribution",
												attributedUserId: member.userId,
											})
										}
									>
										{member.name}
									</DropdownMenuItem>
								))}
							</DropdownMenuContent>
						</DropdownMenu>
					)}

					{goals && (
						<BulkGoalLinkMenu
							goals={goals}
							amounts={selectedTransactions.flatMap((tx) =>
								(tx.splits.length > 0 ? tx.splits : [tx]).map(
									({ amount }) => amount,
								),
							)}
							disabled={bulkAction.isPending}
							onSelect={(link) =>
								runBulk({
									transactionIds: selectedIds,
									action: "set_goal_link",
									goalId: link?.goalId ?? null,
									goalLinkKind: link?.goalLinkKind ?? null,
								})
							}
						/>
					)}

					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={bulkAction.isPending || activeTags.length === 0}
								/>
							}
						>
							<Tag className="size-3.5" />
							Add Tag
						</DropdownMenuTrigger>
						<DropdownMenuContent className="max-h-72 w-48">
							{activeTags.map((tag) => (
								<DropdownMenuItem
									key={tag.id}
									onClick={() =>
										runBulk({
											transactionIds: selectedIds,
											action: "add_tags",
											tagIds: [tag.id],
										})
									}
								>
									<TagLabel tag={tag} dotSize="size-2.5" />
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={bulkAction.isPending || removableTags.length === 0}
								/>
							}
						>
							<X className="size-3.5" />
							Remove Tag
						</DropdownMenuTrigger>
						<DropdownMenuContent className="max-h-72 w-48">
							{removableTags.map((tag) => (
								<DropdownMenuItem
									key={tag.id}
									onClick={() =>
										runBulk({
											transactionIds: selectedIds,
											action: "remove_tags",
											tagIds: [tag.id],
										})
									}
								>
									<TagLabel tag={tag} dotSize="size-2.5" />
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={duplicateLocked || bulkAction.isPending}
						onClick={() =>
							runBulk({ action: "duplicate", transactionIds: selectedIds })
						}
					>
						<Copy className="size-3.5" />
						Duplicate
					</Button>
					{duplicateUnavailableReason && (
						<span className="text-xs text-muted-foreground">
							{duplicateUnavailableReason}
						</span>
					)}

					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={moveLocked || bulkAction.isPending}
						onClick={() => {
							setBulkError(null);
							setMoveSelection(selectedIds);
						}}
					>
						<ArrowRightLeft className="size-3.5" />
						Move to Account
					</Button>

					<Button
						type="button"
						size="sm"
						variant="destructive"
						disabled={amountEditsLocked || bulkAction.isPending}
						onClick={() => setDeleteSelection(selectedTransactions)}
					>
						<Trash2 className="size-3.5" />
						Delete
					</Button>

					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="ml-auto"
						onClick={onClearSelection}
					>
						Deselect
					</Button>
				</div>
			)}

			{memoSelection && (
				<EditMemosDialog
					count={memoSelection.length}
					readOnly={readOnly}
					pending={bulkAction.isPending}
					onCancel={() => setMemoSelection(null)}
					onConfirm={(memo) =>
						runBulk({ action: "set_memo", transactionIds: memoSelection, memo })
					}
				/>
			)}
			{moveSelection && !moveLocked && (
				<MoveTransactionsDialog
					transactions={selectedTransactions}
					destinations={moveDestinations}
					readOnly={readOnly}
					pending={bulkAction.isPending}
					error={bulkError}
					onCancel={() => {
						setMoveSelection(null);
						setBulkError(null);
					}}
					onConfirm={(input) =>
						runBulk({
							action: "move_to_account",
							transactionIds: moveSelection,
							...input,
						})
					}
				/>
			)}
			{!amountEditsLocked && deleteSelection && (
				<DeleteTransactionsDialog
					budgetId={budgetId}
					currency={currency}
					transactions={deleteSelection}
					readOnly={readOnly}
					pending={bulkAction.isPending}
					onCancel={() => setDeleteSelection(null)}
					onConfirm={(confirmedSplitRemovals) =>
						runBulk({
							transactionIds: deleteSelection.map(({ id }) => id),
							action: "delete",
							confirmedSplitRemovals,
						})
					}
				/>
			)}
		</div>
	);
}
