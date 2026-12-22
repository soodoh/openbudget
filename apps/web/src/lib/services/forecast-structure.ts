import { asc, eq } from "drizzle-orm";
import { category, categoryGroup } from "@/db/schema";
import type {
	ForecastEngineCategory,
	ForecastEngineGroup,
} from "@/lib/planning/forecast-month-engine";
import type { DbExecutor } from "./payee-service";

/** Category Groups and Categories of a budget in display order. */
export function loadForecastStructure(
	db: DbExecutor,
	budgetId: string,
): { groups: ForecastEngineGroup[]; categories: ForecastEngineCategory[] } {
	const groups = db
		.select({
			id: categoryGroup.id,
			name: categoryGroup.name,
			kind: categoryGroup.kind,
			isHidden: categoryGroup.isHidden,
			budgetingScope: categoryGroup.budgetingScope,
			flexBucket: categoryGroup.flexBucket,
		})
		.from(categoryGroup)
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
		.all();
	const categories = db
		.select({
			id: category.id,
			groupId: category.groupId,
			name: category.name,
			isHidden: category.isHidden,
			flexBucket: category.flexBucket,
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(asc(category.sortOrder), asc(category.id))
		.all();
	return { groups, categories };
}
