import { UNASSIGNED_REVIEWER_FILTER } from "@/lib/contracts/common";
import type {
	AccountSummary,
	BulkTransactionInput,
	TransactionDto,
	TransactionListFilter,
} from "@/lib/contracts/ledger";

/** Who a Review Queue tab shows: the current Reviewer, Anyone, a named Reviewer, or all. */
export type ReviewerScope =
	| { kind: "me" }
	| { kind: "anyone" }
	| { kind: "member"; userId: string }
	| { kind: "all" };

/** The list filter behind a Reviewer tab. */
export function reviewQueueFilter(
	reviewer: ReviewerScope,
	myUserId: string,
): TransactionListFilter {
	const base: TransactionListFilter = {
		reviewStatus: "needs_review",
		// Opening and Adjustment rows never need review, hidden rows stay hidden.
		isHidden: false,
	};
	switch (reviewer.kind) {
		case "me":
			return { ...base, reviewerId: myUserId };
		case "anyone":
			return { ...base, reviewerId: UNASSIGNED_REVIEWER_FILTER };
		case "member":
			return { ...base, reviewerId: reviewer.userId };
		case "all":
			return base;
	}
}

/** YNAB-style batch groupings over the rows on screen. */
export const REVIEW_GROUPINGS = [
	"none",
	"uncategorized",
	"matched",
	"payee",
	"transfers",
] as const;
export type ReviewGrouping = (typeof REVIEW_GROUPINGS)[number];

export const REVIEW_GROUPING_LABELS: Record<ReviewGrouping, string> = {
	none: "All",
	uncategorized: "Uncategorized",
	matched: "Matched Imports",
	payee: "By Payee",
	transfers: "Transfers",
};

export interface ReviewGroup {
	key: string;
	label: string;
	rows: TransactionDto[];
}

function isTransfer(row: TransactionDto): boolean {
	return row.transferTransactionId !== null;
}

function isUncategorized(
	row: TransactionDto,
	onBudgetByAccountId?: ReadonlyMap<string, boolean>,
): boolean {
	return (
		onBudgetByAccountId?.get(row.accountId) !== false &&
		row.categoryId === null &&
		!isTransfer(row) &&
		row.splits.length === 0
	);
}

const NO_PAYEE_LABEL = "No payee";

/**
 * Groups the queue's rows. `uncategorized`, `matched` and `transfers` keep
 * only the rows that qualify, as one group (Tracking Account rows are never
 * uncategorized); `payee` splits every row by Payee, biggest group first, so
 * one decision can clear many rows.
 */
export function groupReviewRows(
	rows: readonly TransactionDto[],
	grouping: ReviewGrouping,
	accounts?: readonly Pick<AccountSummary, "id" | "onBudget">[],
): ReviewGroup[] {
	const onBudgetByAccountId = accounts
		? new Map(accounts.map((account) => [account.id, account.onBudget]))
		: undefined;
	const only = (
		key: string,
		label: string,
		keep: (row: TransactionDto) => boolean,
	): ReviewGroup[] => {
		const kept = rows.filter(keep);
		return kept.length > 0 ? [{ key, label, rows: kept }] : [];
	};
	switch (grouping) {
		case "none":
			return rows.length > 0
				? [{ key: "all", label: REVIEW_GROUPING_LABELS.none, rows: [...rows] }]
				: [];
		case "uncategorized":
			return only("uncategorized", "Uncategorized", (row) =>
				isUncategorized(row, onBudgetByAccountId),
			);
		case "matched":
			return only(
				"matched",
				"Matched Imports",
				(row) => row.matchState === "matched",
			);
		case "transfers":
			return only("transfers", "Transfers", isTransfer);
		case "payee": {
			const byPayee = new Map<string, ReviewGroup>();
			for (const row of rows) {
				const key = row.payeeId ?? "none";
				const group = byPayee.get(key) ?? {
					key,
					label: row.payeeName ?? NO_PAYEE_LABEL,
					rows: [],
				};
				group.rows.push(row);
				byPayee.set(key, group);
			}
			return [...byPayee.values()].sort(
				(a, b) =>
					b.rows.length - a.rows.length || a.label.localeCompare(b.label),
			);
		}
	}
}

// --- Mobile quick review -----------------------------------------------

export type QuickReviewAction = "mark_reviewed" | "skip" | "reassign";

/** What a row looked like before an action, so Undo can put it back. */
interface QuickReviewPrior {
	reviewNote: string | null;
	reviewerId: string | null;
}

interface QuickReviewEntry {
	action: QuickReviewAction;
	transactionId: string;
	prior: QuickReviewPrior;
}

/** Card-by-card triage over the queue; `cursor` is the card on screen. */
export interface QuickReviewState {
	cards: readonly TransactionDto[];
	cursor: number;
	history: readonly QuickReviewEntry[];
}

export function startQuickReview(
	rows: readonly TransactionDto[],
): QuickReviewState {
	return { cards: rows, cursor: 0, history: [] };
}

export function currentCard(state: QuickReviewState): TransactionDto | null {
	return state.cards[state.cursor] ?? null;
}

/** The server call an action makes, or null when it only moves on (Skip). */
export function quickReviewCommand(
	state: QuickReviewState,
	action: QuickReviewAction,
	reassignTo: string | null = null,
): BulkTransactionInput | null {
	const card = currentCard(state);
	if (!card || action === "skip") return null;
	return action === "mark_reviewed"
		? {
				transactionIds: [card.id],
				action: "set_review_status",
				reviewStatus: "reviewed",
			}
		: {
				transactionIds: [card.id],
				action: "set_reviewer",
				reviewerId: reassignTo,
			};
}

/** Moves to the next card and remembers how to undo what just happened. */
export function advanceQuickReview(
	state: QuickReviewState,
	action: QuickReviewAction,
): QuickReviewState {
	const card = currentCard(state);
	if (!card) return state;
	return {
		...state,
		cursor: state.cursor + 1,
		history: [
			...state.history,
			{
				action,
				transactionId: card.id,
				prior: { reviewNote: card.reviewNote, reviewerId: card.reviewerId },
			},
		],
	};
}

/**
 * Steps back one card. `revert` is the server call that restores the row: a
 * marked-reviewed card goes back to Needs Review with its note, a reassigned
 * one to its old Reviewer. A skipped card needs no call.
 */
export function undoQuickReview(state: QuickReviewState): {
	state: QuickReviewState;
	revert: BulkTransactionInput | null;
} {
	const last = state.history.at(-1);
	if (!last) return { state, revert: null };
	const next: QuickReviewState = {
		...state,
		cursor: state.cursor - 1,
		history: state.history.slice(0, -1),
	};
	if (last.action === "mark_reviewed") {
		return {
			state: next,
			revert: {
				transactionIds: [last.transactionId],
				action: "set_review_status",
				reviewStatus: "needs_review",
				reviewNote: last.prior.reviewNote,
			},
		};
	}
	if (last.action === "reassign") {
		return {
			state: next,
			revert: {
				transactionIds: [last.transactionId],
				action: "set_reviewer",
				reviewerId: last.prior.reviewerId,
			},
		};
	}
	return { state: next, revert: null };
}

/** Tab values: `me`, `anyone`, `all`, or `member:<userId>`. */
export function reviewerScopeToTab(reviewer: ReviewerScope): string {
	return reviewer.kind === "member"
		? `member:${reviewer.userId}`
		: reviewer.kind;
}

export function tabToReviewerScope(tab: string): ReviewerScope {
	if (tab.startsWith("member:")) {
		return { kind: "member", userId: tab.slice("member:".length) };
	}
	return tab === "anyone" || tab === "all" ? { kind: tab } : { kind: "me" };
}
