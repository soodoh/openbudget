import type { GridCategory, GridGroup } from "@/lib/contracts/budget";
import type { BuiltInFocusedView } from "@/lib/contracts/common";

const matchesFocusedView: Record<
	BuiltInFocusedView,
	(row: GridCategory) => boolean
> = {
	all: () => true,
	underfunded: ({ plan }: GridCategory) => plan.needed > 0,
	overfunded: ({ available, plan }: GridCategory) => {
		if (plan.cardPayment) return available > plan.cardPayment.debt;
		const progress = plan.targetProgress;
		return available > 0 && !!progress && progress.funded > progress.baseline;
	},
	snoozed: ({ plan }: GridCategory) => plan.targetSnoozed,
	overspent: ({ available }: GridCategory) => available < 0,
	money_available: ({ available }: GridCategory) => available > 0,
};

export function filterBudgetGrid(
	groups: GridGroup[],
	view: BuiltInFocusedView | ReadonlySet<string>,
	search: string,
) {
	const query = search.trim().toLowerCase();
	const filtered = view !== "all" || query !== "";
	const matchesView =
		typeof view === "string"
			? matchesFocusedView[view]
			: (category: GridCategory) => view.has(category.id);
	const visibleGroups = groups.flatMap((group) => {
		if (group.isHidden) return [];
		const categories = group.categories.filter(
			(category) =>
				!category.isHidden &&
				matchesView(category) &&
				category.name.toLowerCase().includes(query),
		);
		if (filtered && categories.length === 0) return [];
		return [
			{
				...group,
				categories,
				assigned: categories.reduce((sum, cat) => sum + cat.assigned, 0),
				activity: categories.reduce((sum, cat) => sum + cat.activity, 0),
				available: categories.reduce((sum, cat) => sum + cat.available, 0),
			},
		];
	});
	return { visibleGroups, filtered };
}
