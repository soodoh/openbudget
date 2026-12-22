import { and, eq, inArray, isNotNull, isNull, notInArray } from "drizzle-orm";
import { budgetMember, transaction, transactionSplit } from "@/db/schema";
import { type DbExecutor, ServiceError } from "./payee-service";

/**
 * Member Attribution names a member of the Budget; `null` is Shared. Any
 * Budget Role can hold it, Viewers included: attribution slices views and
 * never grants or restricts access (ADR-0007).
 */
export function requireAttributionMember(
	db: DbExecutor,
	budgetId: string,
	userId: string | null | undefined,
): void {
	if (!userId) return;
	const member = db
		.select({ id: budgetMember.id })
		.from(budgetMember)
		.where(
			and(eq(budgetMember.budgetId, budgetId), eq(budgetMember.userId, userId)),
		)
		.get();
	if (!member) throw new ServiceError(404, "Member not found");
}

/**
 * Updates a transaction's split lines that still carried
 * `previousAttributedUserId` so inherited lines follow the parent to
 * `nextAttributedUserId` while per-split overrides stay untouched.
 */
export function propagateAttributionToInheritedSplits(
	db: DbExecutor,
	transactionId: string,
	previousAttributedUserId: string | null,
	nextAttributedUserId: string | null,
): void {
	if (previousAttributedUserId === nextAttributedUserId) return;
	db.update(transactionSplit)
		.set({ attributedUserId: nextAttributedUserId })
		.where(
			and(
				eq(transactionSplit.transactionId, transactionId),
				previousAttributedUserId === null
					? isNull(transactionSplit.attributedUserId)
					: eq(transactionSplit.attributedUserId, previousAttributedUserId),
			),
		)
		.run();
}

/**
 * Reverts Member Attribution to Shared on those of `transactionIds`, and their
 * split lines, that name someone who is no longer a member of the Budget. Run
 * after restoring saved rows; Viewers are members, so they keep theirs.
 */
export function clearNonMemberAttribution(
	db: DbExecutor,
	budgetId: string,
	transactionIds: readonly string[],
): void {
	if (transactionIds.length === 0) return;
	const memberIds = db
		.select({ userId: budgetMember.userId })
		.from(budgetMember)
		.where(eq(budgetMember.budgetId, budgetId));
	db.update(transaction)
		.set({ attributedUserId: null })
		.where(
			and(
				inArray(transaction.id, [...transactionIds]),
				isNotNull(transaction.attributedUserId),
				notInArray(transaction.attributedUserId, memberIds),
			),
		)
		.run();
	db.update(transactionSplit)
		.set({ attributedUserId: null })
		.where(
			and(
				inArray(transactionSplit.transactionId, [...transactionIds]),
				isNotNull(transactionSplit.attributedUserId),
				notInArray(transactionSplit.attributedUserId, memberIds),
			),
		)
		.run();
}
