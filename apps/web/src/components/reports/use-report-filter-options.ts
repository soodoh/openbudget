import { useMemo, useState } from "react";
import { getCurrentMonth } from "@/components/register/register-constants";
import type { GridGroup } from "@/lib/contracts/budget";
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	DASHBOARD_ACCOUNT_FAMILY_LABELS,
} from "@/lib/contracts/common";
import { classifyDashboardAccountFamily } from "@/lib/contracts/dashboard";
import type { AccountSummary, PayeeSummary } from "@/lib/contracts/ledger";
import type {
	ReportFilterDimension,
	ReportFilterValue,
} from "@/lib/contracts/report-filters";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { usePayees } from "@/lib/hooks/use-payees";

/** One value the filters can name, with why it is unusual (Closed or Hidden). */
export interface ReportFilterOption extends ReportFilterValue {
	name: string;
	status?: string;
}

/** Options under the family or Category Group that covers them all, if any. */
export interface ReportFilterOptionGroup {
	parent?: ReportFilterOption;
	options: ReportFilterOption[];
}

export type ReportFilterOptions = Record<
	ReportFilterDimension,
	ReportFilterOptionGroup[]
>;

const hidden = ({ isHidden }: { isHidden: boolean }) =>
	isHidden ? "Hidden" : undefined;

function accountOptions(accounts: AccountSummary[]): ReportFilterOptionGroup[] {
	return DASHBOARD_ACCOUNT_FAMILIES.map((family) => ({
		parent: {
			field: "accountFamilies" as const,
			value: family,
			name: DASHBOARD_ACCOUNT_FAMILY_LABELS[family],
		},
		options: accounts
			.filter((account) => classifyDashboardAccountFamily(account) === family)
			.map(({ id, name, closed }) => ({
				field: "accountIds" as const,
				value: id,
				name,
				status: closed ? "Closed" : undefined,
			})),
	})).filter(({ options }) => options.length > 0);
}

/** Leaves out Credit Card Payment Categories, which no report counts. */
function categoryOptions(groups: GridGroup[]): ReportFilterOptionGroup[] {
	return [
		{
			options: [{ field: "categoryIds", value: null, name: "Uncategorized" }],
		},
		...groups
			.map((group) => ({
				parent: {
					field: "categoryGroupIds" as const,
					value: group.id,
					name: group.name,
					status: hidden(group),
				},
				options: group.categories
					.filter(({ linkedAccountId }) => linkedAccountId === null)
					.map((category) => ({
						field: "categoryIds" as const,
						value: category.id,
						name: category.name,
						status: hidden(category),
					})),
			}))
			.filter(({ options }) => options.length > 0),
	];
}

function payeeOptions(payees: PayeeSummary[]): ReportFilterOptionGroup[] {
	return [
		{
			options: [
				{ field: "payeeIds", value: null, name: "No Payee" },
				...payees.map((payee) => ({
					field: "payeeIds" as const,
					value: payee.id,
					name: payee.name,
					status: hidden(payee),
				})),
			],
		},
	];
}

/** A key that is unique across fields, for lookups and React lists. */
export function reportFilterKey({ field, value }: ReportFilterValue): string {
	return `${field}:${value ?? ""}`;
}

/** Every option by key, with its name. */
function namesByKey(options: ReportFilterOptions): Map<string, string> {
	return new Map(
		Object.values(options)
			.flat()
			.flatMap(({ parent, options }) =>
				parent ? [parent, ...options] : options,
			)
			.map((option) => [reportFilterKey(option), option.name]),
	);
}

/**
 * What the filters can name in the Budget. Closed accounts and hidden Categories
 * and Payees are options too, because they have history.
 */
export function useReportFilterOptions(
	budgetId: string,
	{ budgetAccountsOnly }: { budgetAccountsOnly: boolean },
) {
	const [month] = useState(getCurrentMonth);
	const accounts = useAccounts(budgetId);
	const grid = useBudgetGrid(budgetId, month);
	const payees = usePayees(budgetId);

	const data = useMemo(() => {
		if (!accounts.data || !grid.data || !payees.data) return undefined;
		const all: ReportFilterOptions = {
			account: accountOptions(accounts.data),
			category: categoryOptions(grid.data.groups),
			payee: payeeOptions(payees.data),
		};
		const offered = budgetAccountsOnly
			? {
					...all,
					account: accountOptions(
						accounts.data.filter(({ onBudget }) => onBudget),
					),
				}
			: all;
		return {
			/** The options the report offers. */
			options: offered,
			offeredKeys: new Set(namesByKey(offered).keys()),
			/** The names of all options, offered or not. */
			names: namesByKey(all),
		};
	}, [accounts.data, grid.data, payees.data, budgetAccountsOnly]);
	return {
		data,
		isError: accounts.isError || grid.isError || payees.isError,
	};
}
