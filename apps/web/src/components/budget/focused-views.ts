import type { GridCategory, GridGroup } from "@/lib/contracts/budget";

const matchesFocusedView = {
	All: () => true,
	Underfunded: ({ plan }: GridCategory) => plan.needed > 0,
	Overfunded: ({ available, plan }: GridCategory) => {
		if (plan.cardPayment) return available > plan.cardPayment.debt;
		const progress = plan.targetProgress;
		return available > 0 && !!progress && progress.funded > progress.baseline;
	},
	Snoozed: ({ plan }: GridCategory) => plan.targetSnoozed,
	Overspent: ({ available }: GridCategory) => available < 0,
	"Money Available": ({ available }: GridCategory) => available > 0,
};

export type FocusedView = keyof typeof matchesFocusedView;
export const focusedViews = Object.keys(matchesFocusedView) as FocusedView[];

export function getVisibleGroups(
	groups: GridGroup[],
	view: FocusedView,
	query: string,
): GridGroup[] {
	return groups.flatMap((group) => {
		if (group.isHidden) return [];
		const categories = group.categories.filter(
			(category) =>
				!category.isHidden &&
				matchesFocusedView[view](category) &&
				category.name.toLowerCase().includes(query),
		);
		if ((view !== "All" || query) && categories.length === 0) return [];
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
}
