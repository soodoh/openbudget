import { and, eq } from "drizzle-orm";
import { financialAccount, user, userStarredAccount } from "@/db/schema";
import type { SetStarredAccountInput } from "@/lib/contracts/starred-accounts";
import { requireAccount } from "./account-service";
import type { LedgerDb } from "./payee-service";

type Theme = "light" | "dark" | "system";

export class UserSettingsService {
	private db: LedgerDb;
	constructor(db: LedgerDb) {
		this.db = db;
	}

	listStarredAccountIds(userId: string, budgetId: string): string[] {
		return this.db
			.select({ accountId: userStarredAccount.accountId })
			.from(userStarredAccount)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, userStarredAccount.accountId),
			)
			.where(
				and(
					eq(userStarredAccount.userId, userId),
					eq(financialAccount.budgetId, budgetId),
				),
			)
			.all()
			.map(({ accountId }) => accountId);
	}

	setStarredAccount(
		userId: string,
		budgetId: string,
		{ accountId, starred }: SetStarredAccountInput,
	): void {
		this.db.transaction((tx) => {
			requireAccount(tx, budgetId, accountId);
			if (starred) {
				tx.insert(userStarredAccount)
					.values({ userId, accountId })
					.onConflictDoNothing()
					.run();
			} else {
				tx.delete(userStarredAccount)
					.where(
						and(
							eq(userStarredAccount.userId, userId),
							eq(userStarredAccount.accountId, accountId),
						),
					)
					.run();
			}
		});
	}

	getHideAmounts(userId: string): boolean {
		return (
			this.db
				.select({ hideAmounts: user.hideAmounts })
				.from(user)
				.where(eq(user.id, userId))
				.get()?.hideAmounts ?? false
		);
	}

	setHideAmounts(userId: string, hideAmounts: boolean): void {
		this.db.update(user).set({ hideAmounts }).where(eq(user.id, userId)).run();
	}

	getTheme(userId: string): Theme {
		const row = this.db
			.select({ theme: user.theme })
			.from(user)
			.where(eq(user.id, userId))
			.get();
		return (row?.theme as Theme) ?? "system";
	}

	setTheme(userId: string, theme: Theme): void {
		this.db.update(user).set({ theme }).where(eq(user.id, userId)).run();
	}
}
