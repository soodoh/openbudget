import { and, eq, isNull } from "drizzle-orm";
import { budgetMember, transactionSplit } from "@/db/schema";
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
