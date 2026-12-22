import { and, eq, inArray, isNotNull, ne, notInArray } from "drizzle-orm";
import { budget, budgetMember, transaction } from "@/db/schema";
import {
	DEFAULT_BUDGET_COLLABORATION_SETTINGS,
	type ReviewStatus,
} from "@/lib/contracts/common";
import type { DbExecutor } from "./payee-service";

/**
 * The Budget's Review Queue auto-flag preferences (ADR-0007). They decide
 * whether a new row lands as Needs Review; Opening and Adjustment entries and
 * Pending Transactions never enter the queue, so callers never ask for them.
 */
export interface ReviewPolicy {
	/** Bank sync, file import and Transaction Match rows. */
	autoFlagImported: boolean;
	/** Auto-posted Scheduled Transactions. */
	autoFlagScheduled: boolean;
	/** Any row that still needs a Category. */
	autoFlagUncategorized: boolean;
	/** A flagged row's Reviewer defaults to its Member Attribution. */
	autoAssignReviewerFromAttribution: boolean;
}

/** How a row reached the ledger. A manual entry is flagged only when uncategorized. */
export type ReviewOrigin = "imported" | "scheduled" | "manual";

export interface NewRowReview {
	origin: ReviewOrigin;
	/** The row still needs a Category (not a transfer, split or off-budget row). */
	uncategorized: boolean;
	/** Member Attribution if that member can review (Owner or Editor), else null. */
	attributedReviewerId: string | null;
}

export interface ReviewDecision {
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
}

export function loadReviewPolicy(
	db: DbExecutor,
	budgetId: string,
): ReviewPolicy {
	const row = db
		.select({
			autoFlagImported: budget.autoFlagImported,
			autoFlagScheduled: budget.autoFlagScheduled,
			autoFlagUncategorized: budget.autoFlagUncategorized,
			autoAssignReviewerFromAttribution:
				budget.autoAssignReviewerFromAttribution,
		})
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	return (
		row ?? {
			autoFlagImported: DEFAULT_BUDGET_COLLABORATION_SETTINGS.autoFlagImported,
			autoFlagScheduled:
				DEFAULT_BUDGET_COLLABORATION_SETTINGS.autoFlagScheduled,
			autoFlagUncategorized:
				DEFAULT_BUDGET_COLLABORATION_SETTINGS.autoFlagUncategorized,
			autoAssignReviewerFromAttribution:
				DEFAULT_BUDGET_COLLABORATION_SETTINGS.autoAssignReviewerFromAttribution,
		}
	);
}

/** The auto-flag matrix: whether a new row lands as Needs Review, and with whom. */
export function decideNewRowReview(
	policy: ReviewPolicy,
	row: NewRowReview,
): ReviewDecision {
	const byOrigin =
		(row.origin === "imported" && policy.autoFlagImported) ||
		(row.origin === "scheduled" && policy.autoFlagScheduled);
	const flagged =
		byOrigin || (row.uncategorized && policy.autoFlagUncategorized);
	if (!flagged) return { reviewStatus: "reviewed", reviewerId: null };
	return {
		reviewStatus: "needs_review",
		reviewerId: policy.autoAssignReviewerFromAttribution
			? row.attributedReviewerId
			: null,
	};
}

/**
 * `userId` when they can still review the Budget (an Owner or Editor), else
 * null (Anyone). A removed member or a demoted Viewer cannot hold an open
 * Reviewer assignment.
 */
export function eligibleReviewerId(
	db: DbExecutor,
	budgetId: string,
	userId: string | null | undefined,
): string | null {
	if (!userId) return null;
	const member = db
		.select({ role: budgetMember.role })
		.from(budgetMember)
		.where(
			and(eq(budgetMember.budgetId, budgetId), eq(budgetMember.userId, userId)),
		)
		.get();
	return member && member.role !== "viewer" ? userId : null;
}

/**
 * The member a Member Attribution would assign as Reviewer: only an Owner or
 * Editor can review, so a Viewer's or Shared attribution assigns Anyone.
 */
export const attributedReviewerId = eligibleReviewerId;

/**
 * Sets the Reviewer to Anyone on those of `transactionIds` that are Needs
 * Review and assigned to someone who is no longer an Owner or Editor of the
 * Budget. Run after rows go back to Needs Review; Reviewed rows are left alone
 * because they keep the reviewer who reviewed them.
 */
export function clearIneligibleReviewers(
	db: DbExecutor,
	budgetId: string,
	transactionIds: readonly string[],
): void {
	if (transactionIds.length === 0) return;
	db.update(transaction)
		.set({ reviewerId: null })
		.where(
			and(
				inArray(transaction.id, [...transactionIds]),
				eq(transaction.reviewStatus, "needs_review"),
				isNotNull(transaction.reviewerId),
				notInArray(
					transaction.reviewerId,
					db
						.select({ userId: budgetMember.userId })
						.from(budgetMember)
						.where(
							and(
								eq(budgetMember.budgetId, budgetId),
								ne(budgetMember.role, "viewer"),
							),
						),
				),
			),
		)
		.run();
}
