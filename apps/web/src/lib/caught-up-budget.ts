import { db } from "../db";
import { type BudgetRole, requireBudgetAccess } from "./auth-middleware";
import {
	type CaughtUpLedger,
	catchUpDuePostings,
} from "./services/due-postings";

/**
 * `requireBudgetAccess`, then posts what the Budget has due. For every in-app
 * GET that shows ledger-derived figures. A refused request posts nothing; a
 * `Viewer`'s does post, because the catch-up is a system action.
 */
export async function requireCaughtUpBudget(
	request: Request,
	budgetId: string,
	minRole?: BudgetRole,
): Promise<
	Awaited<ReturnType<typeof requireBudgetAccess>> & { ledger: CaughtUpLedger }
> {
	const access = await requireBudgetAccess(request, budgetId, minRole);
	return { ...access, ledger: catchUpDuePostings(db, budgetId) };
}
