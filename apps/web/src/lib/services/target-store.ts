import { eq } from "drizzle-orm";
import { target } from "@/db/schema";
import type { TargetDefinition } from "@/lib/contracts/budget";
import { generateId } from "@/lib/id";
import type { DbExecutor } from "./payee-service";

/** The stored Target of a Category, or null. */
export function readCategoryTarget(
	db: DbExecutor,
	categoryId: string,
): typeof target.$inferSelect | null {
	return (
		db.select().from(target).where(eq(target.categoryId, categoryId)).get() ??
		null
	);
}

/**
 * Saves the Target of `categoryId`, replacing any it has and keeping its ID and
 * Target Snoozes. Callers check the definition first.
 */
export function saveCategoryTarget(
	db: DbExecutor,
	categoryId: string,
	definition: TargetDefinition,
): typeof target.$inferSelect {
	return db
		.insert(target)
		.values({ id: generateId(), categoryId, ...definition })
		.onConflictDoUpdate({ target: target.categoryId, set: definition })
		.returning()
		.get();
}
