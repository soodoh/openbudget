import { and, eq } from "drizzle-orm";
import { budgetMember } from "@/db/schema";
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
