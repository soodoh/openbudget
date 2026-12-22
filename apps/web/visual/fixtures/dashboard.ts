/** A Zero-Based Budget's Dashboard on the frozen date, 2026-03-15. */
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	DASHBOARD_ACCOUNT_FAMILY_LABELS,
	DASHBOARD_WIDGET_LABELS,
} from "@/lib/contracts/common";
import {
	type DashboardResponse,
	type DashboardWidgetPayloads,
	getDefaultDashboardPreferences,
} from "@/lib/contracts/dashboard";
import type { RecurringOccurrenceDto } from "@/lib/contracts/recurring";

const WIDGET_DESCRIPTIONS = {
	budget_snapshot:
		"Ready to Assign, overspent and underfunded counts, and Targets Summary progress.",
	upcoming_recurring:
		"Missed Scheduled Transactions and those due in the next 30 days.",
	recent_transactions:
		"The latest register rows and a shortcut to the Review Queue.",
	cash_flow:
		"This month's income, expenses, and Savings Rate, with a six-month comparison.",
	net_worth:
		"Net Worth across Budget and Tracking Accounts over the last six months.",
	accounts_summary:
		"Open account balances rolled up across Cash, Credit Cards, and Tracking families.",
} satisfies Record<keyof DashboardWidgetPayloads, string>;

const MONTHS = [
	"2025-10",
	"2025-11",
	"2025-12",
	"2026-01",
	"2026-02",
	"2026-03",
];

function dashboard(payloads: DashboardWidgetPayloads): DashboardResponse {
	const preferences = getDefaultDashboardPreferences("zero_based");
	return {
		budgetId: "budget",
		mode: "zero_based",
		currency: "USD",
		month: "2026-03",
		today: "2026-03-15",
		preferences,
		widgets: preferences.widgetOrder.flatMap((id) =>
			id in WIDGET_DESCRIPTIONS
				? [
						{
							id,
							label: DASHBOARD_WIDGET_LABELS[id],
							description:
								WIDGET_DESCRIPTIONS[id as keyof DashboardWidgetPayloads],
							visible: true,
						},
					]
				: [],
		),
		payloads,
	};
}

function families(totals: Partial<Record<string, [number, number]>>) {
	return DASHBOARD_ACCOUNT_FAMILIES.map((family) => {
		const [balance, accountCount] = totals[family] ?? [0, 0];
		return {
			family,
			label: DASHBOARD_ACCOUNT_FAMILY_LABELS[family],
			balance,
			accountCount,
		};
	});
}

function occurrence(
	overrides: Pick<
		RecurringOccurrenceDto,
		"scheduleId" | "dueDate" | "payeeName" | "expectedAmount"
	> &
		Partial<RecurringOccurrenceDto>,
): RecurringOccurrenceDto {
	return {
		scheduleStatus: "active",
		accountName: "Everyday Checking",
		transferAccountName: null,
		categoryName: null,
		cannotPost: false,
		status: "upcoming",
		override: null,
		awaitingConfirmation: false,
		delta: null,
		resolution: null,
		...overrides,
	};
}

/** Every band with data, including an overspent category and a missed bill. */
export const POPULATED_DASHBOARD = dashboard({
	budget_snapshot: {
		mode: "zero_based",
		month: "2026-03",
		readyToAssign: 124_550,
		overspentCount: 1,
		underfundedCount: 2,
		totalUnderfunded: 34_000,
		targets: {
			totalCount: 5,
			activeCount: 4,
			fundedCount: 2,
			currentMonthTotal: 320_000,
			activeTargetTotal: 300_000,
			fundedTotal: 204_000,
			progressPercent: 68,
			snoozedCount: 1,
			snoozedSubtotal: 20_000,
			nextMonthTotal: 320_000,
			referenceMonthlyIncome: 450_000,
			incomeDelta: 130_000,
		},
	},
	upcoming_recurring: {
		through: "2026-04-14",
		totalDue: 191_999,
		occurrences: [
			occurrence({
				scheduleId: "rent",
				dueDate: "2026-03-01",
				payeeName: "Parkside Apartments",
				categoryName: "Rent",
				expectedAmount: -185_000,
				status: "missed",
			}),
			// Auto-posted and still in the Review Queue.
			occurrence({
				scheduleId: "internet",
				dueDate: "2026-03-14",
				payeeName: "Fibre Internet",
				categoryName: "Utilities",
				expectedAmount: -5_400,
				awaitingConfirmation: true,
				resolution: {
					transactionId: "internet",
					accountId: "checking",
					date: "2026-03-14",
					amount: -5_400,
					via: "schedule",
				},
			}),
			occurrence({
				scheduleId: "streaming",
				dueDate: "2026-03-18",
				payeeName: "Streamline",
				categoryName: "Subscriptions",
				expectedAmount: -1_599,
			}),
		],
	},
	recent_transactions: {
		needsReviewCount: 3,
		transactions: [
			{
				id: "internet",
				date: "2026-03-14",
				amount: -5_400,
				accountName: "Everyday Checking",
				payeeName: "Fibre Internet",
				categoryName: "Utilities",
				reviewStatus: "needs_review",
				entryKind: "normal",
				isTransfer: false,
				splitCount: 0,
				accountClosed: false,
			},
			{
				id: "market",
				date: "2026-03-14",
				amount: -8_642,
				accountName: "Everyday Checking",
				payeeName: "Green Valley Market",
				categoryName: "Groceries",
				reviewStatus: "needs_review",
				entryKind: "normal",
				isTransfer: false,
				splitCount: 0,
				accountClosed: false,
			},
			{
				id: "warehouse",
				date: "2026-03-12",
				amount: -21_390,
				accountName: "Rewards Card",
				payeeName: "Northgate Wholesale Home and Garden Supply",
				categoryName: null,
				reviewStatus: "needs_review",
				entryKind: "normal",
				isTransfer: false,
				splitCount: 3,
				accountClosed: false,
			},
			{
				id: "payment",
				date: "2026-03-08",
				amount: -60_000,
				accountName: "Everyday Checking",
				payeeName: "Transfer: Rewards Card",
				categoryName: null,
				reviewStatus: "reviewed",
				entryKind: "normal",
				isTransfer: true,
				splitCount: 0,
				accountClosed: false,
			},
			{
				id: "paycheck",
				date: "2026-03-01",
				amount: 450_000,
				accountName: "Everyday Checking",
				payeeName: "Acme Payroll",
				categoryName: "Ready to Assign",
				reviewStatus: "reviewed",
				entryKind: "normal",
				isTransfer: false,
				splitCount: 0,
				accountClosed: false,
			},
		],
	},
	cash_flow: {
		month: "2026-03",
		income: 450_000,
		expenses: 291_032,
		net: 158_968,
		savingsRate: 158_968 / 450_000,
		months: [
			[450_000, 380_000],
			[450_000, 412_500],
			[610_000, 540_200],
			[450_000, 468_000],
			[450_000, 355_400],
			[450_000, 291_032],
		].map(([income, expenses], index) => ({
			month: MONTHS[index],
			income,
			expenses,
			net: income - expenses,
		})),
	},
	net_worth: {
		netWorth: 2_482_310,
		change: {
			amount: 382_310,
			ratio: 382_310 / 2_100_000,
			sinceMonth: "2025-10",
		},
		families: [
			{ family: "cash", label: "Cash", netWorth: 1_264_310 },
			{ family: "credit_cards", label: "Credit Cards", netWorth: -182_000 },
			{ family: "tracking", label: "Tracking", netWorth: 1_400_000 },
		],
		points: [
			2_100_000, 2_090_000, 2_180_000, 2_160_000, 2_320_000, 2_482_310,
		].map((netWorth, index) => ({
			month: MONTHS[index],
			isToday: index === MONTHS.length - 1,
			netWorth,
		})),
	},
	accounts_summary: {
		totalBalance: 2_482_310,
		openAccountCount: 4,
		families: families({
			cash: [1_264_310, 2],
			credit_cards: [-182_000, 1],
			tracking: [1_400_000, 1],
		}),
	},
});

/** A new Budget: every band has nothing to show yet. */
export const EMPTY_DASHBOARD = dashboard({
	budget_snapshot: {
		mode: "zero_based",
		month: "2026-03",
		readyToAssign: 0,
		overspentCount: 0,
		underfundedCount: 0,
		totalUnderfunded: 0,
		targets: {
			totalCount: 0,
			activeCount: 0,
			fundedCount: 0,
			currentMonthTotal: 0,
			activeTargetTotal: 0,
			fundedTotal: 0,
			progressPercent: 0,
			snoozedCount: 0,
			snoozedSubtotal: 0,
			nextMonthTotal: null,
			referenceMonthlyIncome: null,
			incomeDelta: null,
		},
	},
	upcoming_recurring: {
		through: "2026-04-14",
		totalDue: 0,
		occurrences: [],
	},
	recent_transactions: { needsReviewCount: 0, transactions: [] },
	cash_flow: {
		month: "2026-03",
		income: 0,
		expenses: 0,
		net: 0,
		savingsRate: null,
		months: MONTHS.map((month) => ({ month, income: 0, expenses: 0, net: 0 })),
	},
	net_worth: {
		netWorth: 0,
		change: { amount: 0, ratio: null, sinceMonth: "2025-10" },
		families: [],
		points: MONTHS.map((month, index) => ({
			month,
			isToday: index === MONTHS.length - 1,
			netWorth: 0,
		})),
	},
	accounts_summary: {
		totalBalance: 0,
		openAccountCount: 0,
		families: families({}),
	},
});
