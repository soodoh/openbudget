import { and, eq } from "drizzle-orm";
import { financialAccount } from "@/db/schema";
import { type DbExecutor, ServiceError } from "./payee-service";

/** The account's row, if it belongs to the Budget; otherwise 404. */
export function requireAccount(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
) {
	const row = db
		.select()
		.from(financialAccount)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(financialAccount.id, accountId),
			),
		)
		.get();
	if (!row) throw new ServiceError(404, "Account not found");
	return row;
}
