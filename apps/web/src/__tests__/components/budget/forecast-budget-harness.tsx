import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import { render } from "vitest-browser-react";
import { BudgetView } from "@/components/budget/budget-view";
import {
	addMonths,
	type BudgetMode,
	type Day,
	type FlexBucket,
	type ForecastLayout,
	type Minor,
	type Month,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import type {
	SavedFocusedView,
	SaveFocusedViewInput,
} from "@/lib/contracts/focused-views";
import {
	type ForecastMonthSummary,
	type ForecastQuickFillInput,
	type ForecastStructure,
	type ForecastStructureGroup,
	type ForecastYearlyCalendar,
	forecastPlanTargetKey,
	type MoveRolloverInput,
	type ResetRolloverInput,
	type RolloverSettings,
	type SetBudgetingScopeInput,
	type SetFlexBucketInput,
	type SetForecastLayoutInput,
	type SetForecastPlannedInput,
	type SetRolloverInput,
} from "@/lib/contracts/forecast";
import type { TransactionDto } from "@/lib/contracts/ledger";
import type { ForecastMonthActuals } from "@/lib/contracts/planning";
import { DifferentiateWithoutColorProvider } from "@/lib/differentiate-without-color";
import { buildForecastCalendar } from "@/lib/planning/forecast-calendar";
import {
	buildForecastRows,
	computeForecastMonths,
} from "@/lib/planning/forecast-month-engine";
import {
	createPlannedResolver,
	type ForecastPlanEntry,
	planForecastPlannedChange,
} from "@/lib/planning/forecast-plan-series";
import {
	planForecastQuickFill,
	QUICK_FILL_AVERAGE_MONTHS,
} from "@/lib/planning/forecast-quick-fill";
import {
	defaultRolloverForBucket,
	planRolloverChange,
	type RolloverMove,
	rolloverSeriesStart,
} from "@/lib/planning/forecast-rollover";
import { AmountsWorkspace } from "../amounts-workspace";

export interface ForecastHarnessOptions {
	currency?: string;
	timezone?: string;
	today?: Day;
	initialMonth?: Month;
	initialLayout?: ForecastLayout;
	readOnly?: boolean;
	mode?: BudgetMode;
	focusedViews?: SavedFocusedView[];
	uncategorized?: Record<Month, { inflow: Minor; outflow: Minor }>;
	hiddenGiftActual?: Record<Month, Minor>;
	hiddenGiftPlanned?: Minor;
	hiddenGiftBucket?: FlexBucket;
	hiddenGiftRolloverStartMonth?: Month;
	/** Groceries' Flex Bucket before the test starts (default `flex`). */
	groceriesBucket?: FlexBucket;
	/** Seeds Rent with Rollover already on from the current month. */
	rentRolloverStartBalance?: Minor;
	transactions?: Array<TransactionDto & { onBudget?: boolean }>;
	transactionPageSize?: number;
	onBeforeCalendarResponse?: (year: number) => Promise<void>;
}

/**
 * Stubs `fetch` with the Forecast API for budget `budget`, without rendering,
 * so visual specs can mount the same data in their own wrapper.
 */
export function stubForecastBudgetApi(options: ForecastHarnessOptions = {}) {
	const currency = options.currency ?? "USD";
	const timezone = options.timezone ?? "America/Los_Angeles";
	const today: Day = options.today ?? "2026-05-18";
	const currentMonth = monthFromDay(today);
	let layout: ForecastLayout = options.initialLayout ?? "flex";
	let flexLayoutInitialized = layout === "flex";
	let savedViews: SavedFocusedView[] = options.focusedViews ?? [];

	const groups: ForecastStructureGroup[] = [
		{
			id: "grp-income",
			name: "Income",
			kind: "income",
			isHidden: false,
			budgetingScope: "by_category",
			flexBucket: "flex",
			categories: [
				{
					id: "cat-salary",
					groupId: "grp-income",
					name: "Salary",
					isHidden: false,
					flexBucket: "flex",
				},
			],
		},
		{
			id: "grp-bills",
			name: "Bills & Housing",
			kind: "expense",
			isHidden: false,
			budgetingScope: "by_category",
			flexBucket: "fixed",
			categories: [
				{
					id: "cat-rent",
					groupId: "grp-bills",
					name: "Rent",
					isHidden: false,
					flexBucket: "fixed",
				},
				{
					id: "cat-insurance",
					groupId: "grp-bills",
					name: "Auto Insurance",
					isHidden: false,
					flexBucket: "non_monthly",
				},
			],
		},
		{
			id: "grp-everyday",
			name: "Everyday Spending",
			kind: "expense",
			isHidden: false,
			budgetingScope: "by_category",
			flexBucket: "flex",
			categories: [
				{
					id: "cat-groceries",
					groupId: "grp-everyday",
					name: "Groceries",
					isHidden: false,
					flexBucket: options.groceriesBucket ?? "flex",
				},
				{
					id: "cat-coffee",
					groupId: "grp-everyday",
					name: "Coffee Shops",
					isHidden: false,
					flexBucket: "flex",
				},
				{
					id: "cat-gifts",
					groupId: "grp-everyday",
					name: "Hidden Gifts",
					isHidden: true,
					flexBucket: options.hiddenGiftBucket ?? "non_monthly",
				},
			],
		},
	];

	let planEntries: ForecastPlanEntry[] = [
		{
			targetKey: "category:cat-salary",
			entryKind: "from",
			month: "2026-01",
			amount: 500_000,
		},
		{
			targetKey: "category:cat-rent",
			entryKind: "from",
			month: "2026-01",
			amount: 200_000,
		},
		{
			targetKey: "category:cat-insurance",
			entryKind: "from",
			month: "2026-01",
			amount: 30_000,
		},
		{
			targetKey: "category:cat-insurance",
			entryKind: "month",
			month: "2026-07",
			amount: 45_000,
		},
		{
			targetKey: "category:cat-insurance",
			entryKind: "month",
			month: "2026-12",
			amount: 50_000,
		},
		{
			targetKey: "flex_budget",
			entryKind: "from",
			month: "2026-01",
			amount: 100_000,
		},
		{
			targetKey: "category:cat-groceries",
			entryKind: "from",
			month: "2026-01",
			amount: 60_000,
		},
		...(options.hiddenGiftPlanned !== undefined
			? [
					{
						targetKey: "category:cat-gifts",
						entryKind: "from" as const,
						month: "2026-01",
						amount: options.hiddenGiftPlanned,
					},
				]
			: []),
	];

	const rolloverSettings = new Map<string, RolloverSettings>([
		[
			"category:cat-insurance",
			{
				enabled: true,
				startMonth: "2026-04",
				startBalance: 5_000,
				disabledFromMonth: null,
				earlierPeriods: [],
			},
		],
		...(options.rentRolloverStartBalance !== undefined
			? ([
					[
						"category:cat-rent",
						{
							enabled: true,
							startMonth: currentMonth,
							startBalance: options.rentRolloverStartBalance,
							disabledFromMonth: null,
							earlierPeriods: [],
						},
					],
				] satisfies [string, RolloverSettings][])
			: []),
		...(options.hiddenGiftRolloverStartMonth
			? ([
					[
						"category:cat-gifts",
						{
							enabled: true,
							startMonth: options.hiddenGiftRolloverStartMonth,
							startBalance: 2_000,
							disabledFromMonth: null,
							earlierPeriods: [],
						},
					],
				] satisfies [string, RolloverSettings][])
			: []),
	]);
	const configuredRollovers = new Set<string>(rolloverSettings.keys());
	const moves: RolloverMove[] = [];
	const resets = new Map<string, { month: Month; balance: Minor }[]>();

	const categoryActualsByMonth: Record<Month, Record<string, Minor>> = {
		"2026-03": {
			"cat-salary": 500_000,
			"cat-rent": 200_000,
			"cat-insurance": 10_000,
			"cat-groceries": 52_000,
			"cat-coffee": 8_000,
		},
		"2026-04": {
			"cat-salary": 500_000,
			"cat-rent": 200_000,
			"cat-insurance": 25_000,
			"cat-groceries": 58_000,
			"cat-coffee": 12_000,
		},
		[currentMonth]: {
			"cat-salary": 500_000,
			"cat-rent": 200_000,
			"cat-insurance": 12_000,
			"cat-groceries": 48_000,
			"cat-coffee": 4_500,
			...(options.hiddenGiftActual?.[currentMonth] !== undefined
				? { "cat-gifts": options.hiddenGiftActual[currentMonth] }
				: {}),
		},
	};
	for (const [m, amount] of Object.entries(options.hiddenGiftActual ?? {})) {
		categoryActualsByMonth[m] = {
			...categoryActualsByMonth[m],
			"cat-gifts": amount,
		};
	}

	const uncategorizedByMonth: Record<Month, { inflow: Minor; outflow: Minor }> =
		options.uncategorized ?? {};

	function buildActuals(firstMonth: Month, lastMonth: Month) {
		const months: ForecastMonthActuals[] = monthRange(
			firstMonth,
			lastMonth,
		).map((m) => {
			const byCat = categoryActualsByMonth[m] ?? {};
			const uncat = uncategorizedByMonth[m] ?? { inflow: 0, outflow: 0 };
			let incomeTotal = uncat.inflow;
			let expenseTotal = uncat.outflow;
			const categories: ForecastMonthActuals["categories"] = [];
			for (const group of groups) {
				for (const cat of group.categories) {
					const val = byCat[cat.id] ?? 0;
					if (group.kind === "income") incomeTotal += val;
					else expenseTotal += val;
					if (val !== 0) {
						categories.push({
							categoryId: cat.id,
							categoryName: cat.name,
							groupKind: group.kind,
							actual: val,
						});
					}
				}
			}
			return {
				month: m,
				categories,
				uncategorizedIncome: uncat.inflow,
				uncategorizedExpenses: uncat.outflow,
				totalIncomeActual: incomeTotal,
				totalExpenseActual: expenseTotal,
			};
		});
		return { startMonth: firstMonth, endMonth: lastMonth, months };
	}

	function computeRange(
		targetLayout: ForecastLayout,
		firstMonth: Month,
		lastMonth: Month,
	): ForecastMonthSummary[] {
		const start = rolloverSeriesStart(rolloverSettings.values(), firstMonth);
		const flatCategories = groups.flatMap((g) => g.categories);
		return computeForecastMonths({
			months: monthRange(firstMonth, lastMonth),
			layout: targetLayout,
			groups,
			categories: flatCategories,
			planned: createPlannedResolver(planEntries),
			actuals: buildActuals(start, lastMonth),
			rollover: {
				settings: rolloverSettings,
				adjustments: { moves, resets },
			},
		});
	}

	function applyPlanEdit(input: SetForecastPlannedInput) {
		const targetKey = forecastPlanTargetKey(input.target);
		const targetEntries = planEntries.filter((e) => e.targetKey === targetKey);
		const change = planForecastPlannedChange(targetEntries, {
			month: input.month,
			amount: input.amount,
			applyToFuture: input.applyToFuture ?? false,
		});
		planEntries = planEntries.filter((entry) => {
			if (entry.targetKey !== targetKey) return true;
			if (
				change.deletes.some(
					(del) =>
						del.entryKind === entry.entryKind && del.month === entry.month,
				)
			) {
				return false;
			}
			if (
				entry.entryKind === change.upsert.entryKind &&
				entry.month === change.upsert.month
			) {
				return false;
			}
			return true;
		});
		planEntries.push({ targetKey, ...change.upsert });
		return change;
	}

	const requests: {
		method: string;
		path: string;
		search: string;
		body: unknown;
	}[] = [];

	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(String(input), location.origin);
		const path = url.pathname.replace("/api/budgets/budget/", "");
		const method = init?.method ?? "GET";
		const body: unknown =
			typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
		requests.push({ method, path, search: url.search, body });
		const ok = () => Response.json({ ok: true });

		if (url.pathname === "/api/settings/hide-amounts" && method === "PUT") {
			return Response.json(body);
		}
		if (path === "focused-views") {
			if (method === "GET") return Response.json(savedViews);
			if (method === "POST") {
				const created = {
					id: `view-${savedViews.length + 1}`,
					...(body as SaveFocusedViewInput),
				};
				savedViews = [...savedViews, created];
				return Response.json(created, { status: 201 });
			}
			if (method === "PUT") {
				const { viewIds } = body as { viewIds: string[] };
				savedViews = viewIds.flatMap((id) =>
					savedViews.filter((view) => view.id === id),
				);
				return ok();
			}
		}
		if (path.startsWith("focused-views/")) {
			const id = path.split("/").at(-1);
			if (method === "PUT") {
				savedViews = savedViews.map((view) =>
					view.id === id
						? { ...view, ...(body as SaveFocusedViewInput) }
						: view,
				);
				return ok();
			}
			if (method === "DELETE") {
				savedViews = savedViews.filter((view) => view.id !== id);
				return ok();
			}
		}
		if (path === "forecast/month" && method === "GET") {
			const m = url.searchParams.get("month") ?? currentMonth;
			return Response.json(computeRange(layout, m, m)[0]);
		}
		if (path === "forecast/structure" && method === "GET") {
			const m = url.searchParams.get("month") ?? undefined;
			const categoryMonth =
				m === undefined ? undefined : computeRange("category", m, m)[0];
			const isFlexExpenseRow = (row: ForecastMonthSummary["rows"][number]) =>
				row.groupKind === "expense" && row.flexBucket === "flex";
			const flexRows = categoryMonth?.rows.filter(isFlexExpenseRow);
			const hiddenFlexRows = categoryMonth?.hiddenActiveCategories.filter(
				(row) => isFlexExpenseRow(row) && row.actual !== 0,
			);
			const response: ForecastStructure = {
				currency,
				timezone,
				today,
				groups: structuredClone(groups),
				rolloverSettings: Object.fromEntries(rolloverSettings),
				...(flexRows !== undefined && { flexRows }),
				...(hiddenFlexRows !== undefined && { hiddenFlexRows }),
			};
			return Response.json(response);
		}
		if (path === "forecast/calendar" && method === "GET") {
			const year = Number(url.searchParams.get("year") ?? today.slice(0, 4));
			if (options.onBeforeCalendarResponse) {
				await options.onBeforeCalendarResponse(year);
			}
			const yyyy = String(year).padStart(4, "0");
			const flatCategories = groups.flatMap((g) => g.categories);
			const calendar: ForecastYearlyCalendar = buildForecastCalendar({
				year,
				currentMonth,
				summaries: computeRange(layout, `${yyyy}-01`, `${yyyy}-12`),
				rowOrder: buildForecastRows(layout, groups, flatCategories).map(
					(r) => r.target,
				),
			});
			return Response.json(calendar);
		}
		if (path === "forecast/layout" && method === "PUT") {
			const next = (body as SetForecastLayoutInput).layout;
			let seededFlexBudget: { month: Month; amount: Minor } | null = null;
			if (next === "flex" && layout === "category" && !flexLayoutInitialized) {
				const catSummary = computeRange(
					"category",
					currentMonth,
					currentMonth,
				)[0];
				const sum = [...catSummary.rows, ...catSummary.hiddenActiveCategories]
					.filter((r) => r.groupKind === "expense" && r.flexBucket === "flex")
					.reduce((acc, r) => acc + r.planned, 0);
				if (sum > 0) {
					applyPlanEdit({
						target: { kind: "flex_budget" },
						month: currentMonth,
						amount: sum,
						applyToFuture: true,
					});
					seededFlexBudget = { month: currentMonth, amount: sum };
				}
			}
			layout = next;
			if (next === "flex") flexLayoutInitialized = true;
			return Response.json({ layout, seededFlexBudget });
		}
		if (path === "forecast/plans/preview" && method === "POST") {
			const parsed = body as SetForecastPlannedInput;
			const targetKey = forecastPlanTargetKey(parsed.target);
			const targetEntries = planEntries.filter(
				(e) => e.targetKey === targetKey,
			);
			const change = planForecastPlannedChange(targetEntries, {
				month: parsed.month,
				amount: parsed.amount,
				applyToFuture: parsed.applyToFuture ?? false,
			});
			return Response.json({ overwrittenMonths: change.overwrittenMonths });
		}
		if (path === "forecast/plans" && method === "PUT") {
			const parsed = body as SetForecastPlannedInput;
			const change = applyPlanEdit(parsed);
			return Response.json({
				target: parsed.target,
				month: parsed.month,
				planned: parsed.amount,
				applyToFuture: parsed.applyToFuture ?? false,
				overwrittenMonths: change.overwrittenMonths,
			});
		}
		if (path === "forecast/flex-buckets" && method === "PUT") {
			const { target, bucket } = body as SetFlexBucketInput;
			if (target.kind === "category_group") {
				const group = groups.find((g) => g.id === target.groupId);
				if (group) group.flexBucket = bucket;
			} else {
				for (const group of groups) {
					const cat = group.categories.find((c) => c.id === target.categoryId);
					if (cat) cat.flexBucket = bucket;
				}
			}
			const key = forecastPlanTargetKey(target);
			if (!configuredRollovers.has(key)) {
				const cur = rolloverSettings.get(key) ?? {
					enabled: false,
					startMonth: null,
					startBalance: 0,
					disabledFromMonth: null,
					earlierPeriods: [],
				};
				const wantOn = defaultRolloverForBucket(bucket);
				if (wantOn !== cur.enabled) {
					rolloverSettings.set(
						key,
						planRolloverChange(
							cur,
							wantOn
								? { enabled: true, startMonth: currentMonth }
								: { enabled: false },
							currentMonth,
						),
					);
				}
			}
			return Response.json({ target, bucket });
		}
		if (path === "forecast/budgeting-scope" && method === "PUT") {
			const { groupId, scope } = body as SetBudgetingScopeInput;
			const group = groups.find((g) => g.id === groupId);
			if (group) group.budgetingScope = scope;
			return Response.json({ groupId, scope });
		}
		if (
			(path === "forecast/quick-fill/preview" ||
				path === "forecast/quick-fill") &&
			method === "POST"
		) {
			const parsed = body as ForecastQuickFillInput;
			const flatCategories = groups.flatMap((g) => g.categories);
			let rowTargets = buildForecastRows(layout, groups, flatCategories).filter(
				(r) => !r.isHidden,
			);
			if (parsed.target) {
				const key = forecastPlanTargetKey(parsed.target);
				rowTargets = rowTargets.filter(
					(r) => forecastPlanTargetKey(r.target) === key,
				);
			}
			const plan = planForecastQuickFill({
				month: parsed.month,
				source: parsed.source,
				applyToFuture: parsed.applyToFuture ?? false,
				rows: rowTargets,
				summaries: computeRange(
					layout,
					addMonths(parsed.month, -QUICK_FILL_AVERAGE_MONTHS),
					parsed.month,
				),
				scheduledNet: new Map<string, Minor>([["cat-rent", 200_000]]),
				entries: planEntries,
			});
			if (path === "forecast/quick-fill") {
				for (const { row } of plan.rows) {
					applyPlanEdit({
						target: row.target,
						month: parsed.month,
						amount: row.planned,
						applyToFuture: parsed.applyToFuture,
					});
				}
			}
			return Response.json({
				month: parsed.month,
				source: parsed.source,
				applyToFuture: parsed.applyToFuture ?? false,
				rows: plan.rows.map(({ row }) => row),
			});
		}
		if (path === "forecast/rollover" && method === "PUT") {
			const parsed = body as SetRolloverInput;
			const key = forecastPlanTargetKey(parsed.target);
			const current = rolloverSettings.get(key) ?? {
				enabled: false,
				startMonth: null,
				startBalance: 0,
				disabledFromMonth: null,
				earlierPeriods: [],
			};
			if (!parsed.enabled && !current.enabled) {
				return Response.json(
					{ error: "Rollover is already off" },
					{ status: 422 },
				);
			}
			const next = planRolloverChange(current, parsed, currentMonth);
			rolloverSettings.set(key, next);
			configuredRollovers.add(key);
			return Response.json({ target: parsed.target, settings: next });
		}
		if (path === "forecast/rollover/move" && method === "POST") {
			const parsed = body as MoveRolloverInput;
			moves.push({
				from: forecastPlanTargetKey(parsed.from),
				to: forecastPlanTargetKey(parsed.to),
				month: parsed.month,
				amount: parsed.amount,
			});
			return Response.json(parsed);
		}
		if (path === "forecast/rollover/reset" && method === "POST") {
			const parsed = body as ResetRolloverInput;
			const key = forecastPlanTargetKey(parsed.target);
			const list = (resets.get(key) ?? []).filter(
				(r) => r.month !== parsed.month,
			);
			list.push({ month: parsed.month, balance: parsed.balance });
			resets.set(key, list);
			return Response.json(parsed);
		}
		if (path === "transactions" && method === "GET") {
			const categoryId = url.searchParams.get("categoryId");
			const categoryIds = url.searchParams
				.getAll("categoryIds")
				.flatMap((entry) => entry.split(","))
				.map((entry) => entry.trim())
				.filter((entry) => entry.length > 0);
			const wantedCategoryIds = new Set([
				...(categoryId ? [categoryId] : []),
				...categoryIds,
			]);
			const uncategorizedParam = url.searchParams.get("uncategorized");
			const onBudgetParam = url.searchParams.get("onBudget");
			const entryKindParam = url.searchParams.get("entryKind");
			const isHiddenParam = url.searchParams.get("isHidden");
			const startDate =
				url.searchParams.get("startDate") ?? `${currentMonth}-01`;
			const endDate = url.searchParams.get("endDate");
			const cursor = url.searchParams.get("cursor");

			const fallbackCategoryId =
				categoryId ?? categoryIds[0] ?? "cat-groceries";
			const source: Array<TransactionDto & { onBudget?: boolean }> =
				options.transactions ?? [
					{
						id: "txn-1",
						accountId: "acc-1",
						accountName: "Joint Checking",
						onBudget: true,
						date: `${startDate.slice(0, 7)}-12`,
						amount: -12_000,
						payeeId: "pay-1",
						payeeName:
							fallbackCategoryId === "cat-insurance"
								? "State Farm Insurance"
								: "Trader Joe's",
						categoryId:
							uncategorizedParam === "true" ? null : fallbackCategoryId,
						categoryName: uncategorizedParam === "true" ? null : "Groceries",
						memo: "Monthly charge",
						originalStatement: null,
						cleared: true,
						reconciled: false,
						reviewStatus: "reviewed",
						reviewerId: null,
						reviewNote: null,
						isHidden: false,
						transferTransactionId: null,
						scheduledTransactionId: null,
						importId: null,
						entryKind: "normal",
						tags: [],
						splits: [],
					},
				];

			const isUncategorizedTxn = (txn: TransactionDto): boolean => {
				if (txn.splits.length > 0) {
					return txn.splits.some(
						(s) => s.categoryId === null && s.transferTransactionId === null,
					);
				}
				return txn.categoryId === null && txn.transferTransactionId === null;
			};

			const filtered = source.filter((txn) => {
				if (onBudgetParam !== null) {
					if ((txn.onBudget ?? true) !== (onBudgetParam === "true")) {
						return false;
					}
				}
				if (entryKindParam !== null && txn.entryKind !== entryKindParam) {
					return false;
				}
				if (
					isHiddenParam !== null &&
					txn.isHidden !== (isHiddenParam === "true")
				) {
					return false;
				}
				if (txn.date < startDate) return false;
				if (endDate !== null && txn.date > endDate) return false;
				if (wantedCategoryIds.size > 0) {
					const matchesParent =
						txn.categoryId !== null && wantedCategoryIds.has(txn.categoryId);
					const matchesSplit = txn.splits.some(
						(s) => s.categoryId !== null && wantedCategoryIds.has(s.categoryId),
					);
					if (!matchesParent && !matchesSplit) return false;
				}
				if (uncategorizedParam !== null) {
					if (isUncategorizedTxn(txn) !== (uncategorizedParam === "true")) {
						return false;
					}
				}
				return true;
			});

			const pageSize = options.transactionPageSize ?? 50;
			const startIndex = cursor
				? Math.max(0, filtered.findIndex((txn) => txn.id === cursor) + 1)
				: 0;
			const page = filtered.slice(startIndex, startIndex + pageSize);
			const nextCursor =
				startIndex + pageSize < filtered.length
					? (page.at(-1)?.id ?? null)
					: null;

			return Response.json({
				transactions: page.map(({ onBudget: _onBudget, ...dto }) => dto),
				nextCursor,
				hiddenCount: 0,
			});
		}
		throw new Error(`Unexpected Forecast test request: ${method} ${path}`);
	});

	return {
		currentMonth,
		requests,
		setBucket: (categoryId: string, bucket: FlexBucket) => {
			for (const g of groups) {
				const c = g.categories.find((cat) => cat.id === categoryId);
				if (c) c.flexBucket = bucket;
			}
		},
	};
}

export async function renderForecastBudget(
	options: ForecastHarnessOptions = {},
) {
	const { currentMonth, requests, setBucket } = stubForecastBudgetApi(options);

	async function mount({
		readOnly = options.readOnly ?? false,
		mode = options.mode ?? "forecast",
		initialMonth = options.initialMonth ?? currentMonth,
	}: {
		readOnly?: boolean;
		mode?: BudgetMode;
		initialMonth?: Month;
	} = {}) {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 60_000 } },
		});
		const screen = await render(
			<QueryClientProvider client={client}>
				<AmountsWorkspace>
					<DifferentiateWithoutColorProvider value={false}>
						<BudgetView
							budgetId="budget"
							readOnly={readOnly}
							mode={mode}
							initialMonth={initialMonth}
						/>
					</DifferentiateWithoutColorProvider>
				</AmountsWorkspace>
			</QueryClientProvider>,
		);
		return { screen, client };
	}

	let mounted = await mount();
	return {
		requests,
		setBucket,
		async reload(reloadOptions?: {
			readOnly?: boolean;
			mode?: BudgetMode;
			initialMonth?: Month;
		}) {
			await mounted.screen.unmount();
			mounted = await mount(reloadOptions);
		},
	};
}
