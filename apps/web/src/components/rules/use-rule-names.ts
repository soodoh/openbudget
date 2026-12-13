import { useMemo, useState } from "react";
import { getCurrentMonth } from "@/components/register/register-constants";
import { showsAttribution } from "@/lib/budget-groups";
import type { BudgetMode } from "@/lib/contracts/common";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { useMembers } from "@/lib/hooks/use-members";
import { usePayees } from "@/lib/hooks/use-payees";
import { useTags } from "@/lib/hooks/use-tags";
import type { RuleNames } from "@/lib/transaction-rule-summary";

const byId = (rows: readonly { id: string; name: string }[] | undefined) =>
	new Map((rows ?? []).map(({ id, name }) => [id, name]));

/** Names for the Payees, Accounts, Categories, Tags, and Reviewers rules point at. */
export function useRuleNames(
	budgetId: string,
	mode: BudgetMode,
	currency: string,
	showAttributionOnSolo?: boolean,
): RuleNames {
	const [month] = useState(getCurrentMonth);
	const payees = usePayees(budgetId).data;
	const accounts = useAccounts(budgetId).data;
	const tags = useTags(budgetId).data;
	const groups = useBudgetGrid(budgetId, month).data?.groups;
	const members = useMembers(budgetId).data;
	return useMemo(
		() => ({
			payees: byId(payees),
			accounts: byId(accounts),
			categories: byId(groups?.flatMap((group) => group.categories)),
			tags: byId(tags),
			members: new Map(
				(members ?? []).map(({ userId, name }) => [userId, name]),
			),
			reviewers: new Map(
				(members ?? [])
					.filter(({ role }) => role !== "viewer")
					.map(({ userId, name }) => [userId, name]),
			),
			showAttribution: showsAttribution({ members, showAttributionOnSolo }),
			currency,
			mode,
		}),
		[
			payees,
			accounts,
			tags,
			groups,
			members,
			showAttributionOnSolo,
			currency,
			mode,
		],
	);
}
