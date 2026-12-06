import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import { user } from "../../db/schema";

type Db = BunSQLiteDatabase<typeof schema>;
type Theme = "light" | "dark" | "system";

export class UserSettingsService {
	private db: Db;
	constructor(db: Db) {
		this.db = db;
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
