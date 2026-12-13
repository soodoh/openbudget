import type { GridCategory, GridGroup } from "@/lib/contracts/budget";
import type { Day, Month } from "@/lib/contracts/common";
import {
	extractCsvHeaders,
	guessCsvColumnMap as guessCsvColumnMapClient,
} from "@/lib/csv-import";

export { extractCsvHeaders, guessCsvColumnMapClient };

export function getTodayDay(): Day {
	const now = new Date();
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

export function getCurrentMonth(): Month {
	return getTodayDay().slice(0, 7);
}

export function flattenCategories(groups: GridGroup[]): GridCategory[] {
	return groups.flatMap((g) => g.categories);
}

export function findCategoryName(
	groups: GridGroup[],
	categoryId: string | null,
): string | null {
	if (!categoryId) return null;
	for (const group of groups) {
		const found = group.categories.find((c) => c.id === categoryId);
		if (found) return found.name;
	}
	return null;
}
