import { useMemo, useState } from "react";
import { getCurrentMonth } from "@/components/register/register-constants";
import { showsAttribution } from "@/lib/budget-groups";
import type { GridGroup, MemberAvatarDto } from "@/lib/contracts/budget";
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	DASHBOARD_ACCOUNT_FAMILY_LABELS,
	FLEX_BUCKET_LABELS,
	FLEX_BUCKETS,
} from "@/lib/contracts/common";
import { classifyDashboardAccountFamily } from "@/lib/contracts/dashboard";
import type { GoalDto } from "@/lib/contracts/goals";
import type {
	AccountSummary,
	PayeeSummary,
	TagSummary,
} from "@/lib/contracts/ledger";
import {
	REPORT_FILTER_DIMENSIONS,
	type ReportFilterDimension,
	type ReportFilterValue,
} from "@/lib/contracts/report-filters";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { useBudgets } from "@/lib/hooks/use-budgets";
import { useGoals } from "@/lib/hooks/use-goals";
import { usePayees } from "@/lib/hooks/use-payees";
import { useTags } from "@/lib/hooks/use-tags";

/**
 * One value the filters can name, with why it is unusual (Closed, Hidden or
 * Archived).
 */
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

function flexBucketOptions(): ReportFilterOptionGroup[] {
	return [
		{
			options: FLEX_BUCKETS.map((bucket) => ({
				field: "flexBuckets",
				value: bucket,
				name: FLEX_BUCKET_LABELS[bucket],
			})),
		},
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

function tagOptions(tags: TagSummary[]): ReportFilterOptionGroup[] {
	if (tags.length === 0) return [];
	return [
		{
			options: tags.map((tag) => ({
				field: "tagIds",
				value: tag.id,
				name: tag.name,
				status: tag.isArchived ? "Archived" : undefined,
			})),
		},
	];
}

function memberOptions(
	members: readonly MemberAvatarDto[],
): ReportFilterOptionGroup[] {
	return [
		{
			options: [
				{ field: "attributedUserIds", value: null, name: "Shared" },
				...members.map((member) => ({
					field: "attributedUserIds" as const,
					value: member.userId,
					name: member.name,
				})),
			],
		},
	];
}

function goalOptions(goals: readonly GoalDto[]): ReportFilterOptionGroup[] {
	if (goals.length === 0) return [];
	return [
		{
			options: goals.map((goal) => ({
				field: "goalIds",
				value: goal.id,
				name: goal.name,
				status: goal.isArchived ? "Archived" : undefined,
			})),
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
 * What the filters can name in the Budget. Closed accounts, hidden Categories and
 * Payees, and archived Tags and Goals are options too, because they have
 * history.
 */
export function useReportFilterOptions(
	budgetId: string,
	{ budgetAccountsOnly }: { budgetAccountsOnly: boolean },
) {
	const [month] = useState(getCurrentMonth);
	const accounts = useAccounts(budgetId);
	const grid = useBudgetGrid(budgetId, month);
	const payees = usePayees(budgetId);
	const tags = useTags(budgetId);
	const budgets = useBudgets();
	const budget = budgets.data?.find(({ id }) => id === budgetId);
	const forecast = budget?.mode === "forecast";
	const goals = useGoals(budgetId, forecast);

	const data = useMemo(() => {
		if (
			!accounts.data ||
			!grid.data ||
			!payees.data ||
			!tags.data ||
			!budgets.data ||
			(forecast && !goals.data)
		)
			return undefined;
		const attribution = budget !== undefined && showsAttribution(budget);
		const all: ReportFilterOptions = {
			account: accountOptions(accounts.data),
			category: categoryOptions(grid.data.groups),
			flexBucket: forecast ? flexBucketOptions() : [],
			payee: payeeOptions(payees.data),
			tag: tagOptions(tags.data),
			member: attribution ? memberOptions(budget.members ?? []) : [],
			goal: goalOptions(goals.data?.goals ?? []),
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
			/**
			 * The dimensions the Budget has at all: Member Attribution only where
			 * it shows, and Flex Buckets and Goals only in Forecast Mode.
			 */
			dimensions: REPORT_FILTER_DIMENSIONS.filter(
				(dimension) =>
					(dimension !== "member" || attribution) &&
					((dimension !== "flexBucket" && dimension !== "goal") || forecast),
			),
		};
	}, [
		accounts.data,
		grid.data,
		payees.data,
		tags.data,
		budgets.data,
		goals.data,
		budget,
		forecast,
		budgetAccountsOnly,
	]);
	return {
		data,
		isError: [accounts, grid, payees, tags, budgets, goals].some(
			({ isError }) => isError,
		),
	};
}
