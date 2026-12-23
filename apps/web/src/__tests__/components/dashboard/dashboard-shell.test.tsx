import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
	useParams,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { BudgetLandingRedirect } from "@/components/navigation/budget-landing-redirect";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { BudgetSummary } from "@/lib/contracts/budget";
import {
	type BudgetRole,
	DASHBOARD_WIDGET_LABELS,
	type DashboardWidgetId,
} from "@/lib/contracts/common";
import {
	type DashboardAccountsSummaryPayload,
	type DashboardBudgetSnapshotPayload,
	type DashboardCashFlowPayload,
	type DashboardGoalsProgressPayload,
	type DashboardInvestmentsSummaryPayload,
	type DashboardNetWorthPayload,
	type DashboardPreferences,
	type DashboardRecentTransactionsPayload,
	type DashboardResponse,
	type DashboardUpcomingRecurringPayload,
	DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE,
	normalizeDashboardPreferences,
	type UpdateDashboardPreferencesInput,
} from "@/lib/contracts/dashboard";
import type { RecurringOccurrenceDto } from "@/lib/contracts/recurring";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";
import { Route as AccountsRoute } from "@/routes/_authenticated/budgets/$budgetId/accounts/index";
import { makeRecurringOccurrence } from "../../recurring-fixture";
import { stubRegisterApi } from "../register/register-harness";

afterEach(() => vi.unstubAllGlobals());

const zeroBasedBudget: BudgetSummary = {
	id: "zb-1",
	name: "Household Zero-Based",
	currency: "USD",
	mode: "zero_based",
	timezone: "UTC",
	role: "owner",
};

const forecastBudget: BudgetSummary = {
	id: "fc-1",
	name: "Shared Forecast",
	currency: "USD",
	mode: "forecast",
	timezone: "UTC",
	role: "owner",
};

const zeroBasedSnapshot: DashboardBudgetSnapshotPayload = {
	mode: "zero_based",
	month: "2026-03",
	readyToAssign: 159_999,
	overspentCount: 2,
	underfundedCount: 1,
	totalUnderfunded: 30_000,
	targets: {
		totalCount: 3,
		activeCount: 2,
		fundedCount: 1,
		currentMonthTotal: 140_000,
		activeTargetTotal: 120_000,
		fundedTotal: 90_000,
		progressPercent: 75,
		snoozedCount: 1,
		snoozedSubtotal: 20_000,
		nextMonthTotal: 140_000,
		referenceMonthlyIncome: 200_000,
		incomeDelta: 60_000,
	},
};

const forecastFlexSnapshot: DashboardBudgetSnapshotPayload = {
	mode: "forecast",
	month: "2026-03",
	layout: "flex",
	leftToBudget: 200_000,
	expectedIncome: 500_000,
	plannedExpenses: 300_000,
	plannedGoals: 0,
	actualIncome: 500_000,
	actualExpenses: 240_000,
	flex: {
		planned: 100_000,
		actual: 40_000,
		remaining: 60_000,
		rolloverActive: false,
		rolloverCarry: 0,
		fixedPlanned: 200_000,
		nonMonthlyPlanned: 0,
		pacing: {
			today: "2026-03-15",
			dayOfMonth: 15,
			daysInMonth: 31,
			monthProgressPercent: 48,
		},
	},
	category: null,
};

const forecastCategorySnapshot: DashboardBudgetSnapshotPayload = {
	mode: "forecast",
	month: "2026-03",
	layout: "category",
	leftToBudget: 250_000,
	expectedIncome: 500_000,
	plannedExpenses: 250_000,
	plannedGoals: 0,
	actualIncome: 500_000,
	actualExpenses: 250_000,
	flex: null,
	category: {
		expensePlanned: 250_000,
		expenseActual: 250_000,
		expenseRolloverCarry: 0,
		expenseRemaining: 0,
		overBudgetCount: 1,
		onTrackCount: 1,
		totalCategoryCount: 2,
	},
};

const defaultAccountsPayload: DashboardAccountsSummaryPayload = {
	totalBalance: 620_000,
	openAccountCount: 4,
	families: [
		{ family: "cash", label: "Cash", balance: 145_000, accountCount: 2 },
		{
			family: "credit_cards",
			label: "Credit Cards",
			balance: -25_000,
			accountCount: 1,
		},
		{ family: "loans", label: "Loans", balance: 0, accountCount: 0 },
		{
			family: "investments",
			label: "Investments",
			balance: 0,
			accountCount: 0,
		},
		{
			family: "tracking",
			label: "Tracking",
			balance: 500_000,
			accountCount: 1,
		},
	],
};

const netWorthPayload: DashboardNetWorthPayload = {
	netWorth: 20_480_000,
	change: { amount: 100_000, ratio: 0.0049, sinceMonth: "2026-01" },
	families: [
		{ family: "cash", label: "Cash", netWorth: 600_000 },
		{ family: "credit_cards", label: "Credit Cards", netWorth: -120_000 },
		{ family: "tracking", label: "Tracking", netWorth: 20_000_000 },
	],
	points: [
		{ month: "2026-01", isToday: false, netWorth: 20_380_000 },
		{ month: "2026-02", isToday: false, netWorth: 20_280_000 },
		{ month: "2026-03", isToday: true, netWorth: 20_480_000 },
	],
};

const cashFlowPayload: DashboardCashFlowPayload = {
	month: "2026-03",
	income: 600_000,
	expenses: 400_000,
	net: 200_000,
	savingsRate: 1 / 3,
	months: [
		{ month: "2026-02", income: 300_000, expenses: 450_000, net: -150_000 },
		{ month: "2026-03", income: 600_000, expenses: 400_000, net: 200_000 },
	],
};

function makeOccurrence(
	overrides: Partial<RecurringOccurrenceDto> &
		Pick<RecurringOccurrenceDto, "scheduleId" | "dueDate" | "payeeName">,
): RecurringOccurrenceDto {
	return makeRecurringOccurrence({
		categoryName: null,
		expectedAmount: -150_000,
		...overrides,
	});
}

/** The worked acceptance example's two Scheduled Transactions. */
const upcomingPayload: DashboardUpcomingRecurringPayload = {
	through: "2026-04-24",
	totalDue: 158_000,
	occurrences: [
		makeOccurrence({
			scheduleId: "rent",
			dueDate: "2026-03-20",
			payeeName: "Rent",
			status: "missed",
		}),
		makeOccurrence({
			scheduleId: "internet",
			dueDate: "2026-04-05",
			payeeName: "Internet",
			expectedAmount: -8_000,
		}),
	],
};

const recentPayload: DashboardRecentTransactionsPayload = {
	needsReviewCount: 1,
	transactions: [
		{
			id: "tx-market",
			date: "2026-03-24",
			amount: -4_500,
			accountName: "Checking",
			payeeName: "Market",
			categoryName: "Groceries",
			reviewStatus: "needs_review",
			entryKind: "normal",
			isTransfer: false,
			splitCount: 0,
			accountClosed: false,
		},
	],
};

interface FakeDashboardApiOptions {
	upcomingRecurring?: DashboardUpcomingRecurringPayload;
	recentTransactions?: DashboardRecentTransactionsPayload;
	netWorth?: DashboardNetWorthPayload;
	cashFlow?: DashboardCashFlowPayload;
	budget: BudgetSummary;
	budgetSnapshot: DashboardBudgetSnapshotPayload;
	accountsSummary?: DashboardAccountsSummaryPayload;
	goalsProgress?: DashboardGoalsProgressPayload;
	investmentsSummary?: DashboardInvestmentsSummaryPayload;
	initialPrefsByUser?: Record<string, DashboardPreferences>;
	activeUserId?: string;
}

function createFakeDashboardApi({
	budget,
	budgetSnapshot,
	accountsSummary = defaultAccountsPayload,
	initialPrefsByUser = {},
	activeUserId = "user-1",
	netWorth,
	cashFlow,
	upcomingRecurring,
	recentTransactions,
	goalsProgress,
	investmentsSummary,
}: FakeDashboardApiOptions) {
	let upcoming = upcomingRecurring;
	let recent = recentTransactions;
	const writes = vi.fn();
	const prefsByUser = new Map<string, DashboardPreferences>(
		Object.entries(initialPrefsByUser),
	);
	let currentUserId = activeUserId;
	const mutations = vi.fn();

	function getPrefs(userId: string): DashboardPreferences {
		return (
			prefsByUser.get(userId) ?? normalizeDashboardPreferences({}, budget.mode)
		);
	}

	function buildDashboard(userId: string): DashboardResponse {
		const preferences = getPrefs(userId);
		const hidden = new Set(preferences.hiddenWidgetIds);
		const registered: DashboardWidgetId[] = [
			"budget_snapshot",
			"accounts_summary",
			...(netWorth ? (["net_worth"] as const) : []),
			...(cashFlow ? (["cash_flow"] as const) : []),
			...(upcoming ? (["upcoming_recurring"] as const) : []),
			...(recent ? (["recent_transactions"] as const) : []),
			...(goalsProgress ? (["goals_progress"] as const) : []),
			...(investmentsSummary ? (["investments_summary"] as const) : []),
		];
		const widgets = preferences.widgetOrder
			.filter((id) => registered.includes(id))
			.map((id) => ({
				id,
				label: DASHBOARD_WIDGET_LABELS[id],
				description: `${DASHBOARD_WIDGET_LABELS[id]} description.`,
				visible: !hidden.has(id),
			}));
		const payloads: DashboardResponse["payloads"] = {};
		if (!hidden.has("budget_snapshot")) {
			payloads.budget_snapshot = budgetSnapshot;
		}
		if (!hidden.has("accounts_summary")) {
			payloads.accounts_summary = accountsSummary;
		}
		if (netWorth && !hidden.has("net_worth")) payloads.net_worth = netWorth;
		if (cashFlow && !hidden.has("cash_flow")) payloads.cash_flow = cashFlow;
		if (upcoming && !hidden.has("upcoming_recurring")) {
			payloads.upcoming_recurring = upcoming;
		}
		if (recent && !hidden.has("recent_transactions")) {
			payloads.recent_transactions = recent;
		}
		if (goalsProgress && !hidden.has("goals_progress")) {
			payloads.goals_progress = goalsProgress;
		}
		if (investmentsSummary && !hidden.has("investments_summary")) {
			payloads.investments_summary = investmentsSummary;
		}
		return {
			budgetId: budget.id,
			mode: budget.mode,
			currency: budget.currency,
			month: "2026-03",
			today: "2026-03-15",
			preferences,
			widgets,
			payloads,
		};
	}

	const fetchMock = vi.fn(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			const body =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

			if (method === "GET" && url.endsWith(`/budgets/${budget.id}/dashboard`)) {
				return Response.json(buildDashboard(currentUserId));
			}
			if (
				method === "GET" &&
				url.endsWith(`/budgets/${budget.id}/dashboard/preferences`)
			) {
				return Response.json(getPrefs(currentUserId));
			}
			if (
				method === "PUT" &&
				url.endsWith(`/budgets/${budget.id}/dashboard/preferences`)
			) {
				mutations(currentUserId, "PUT", body);
				const current = getPrefs(currentUserId);
				const patch = body as UpdateDashboardPreferencesInput;
				const next = normalizeDashboardPreferences(
					{
						defaultLandingTab:
							patch.defaultLandingTab ?? current.defaultLandingTab,
						widgetOrder: patch.widgetOrder ?? current.widgetOrder,
						hiddenWidgetIds: patch.hiddenWidgetIds ?? current.hiddenWidgetIds,
					},
					budget.mode,
				);
				prefsByUser.set(currentUserId, next);
				return Response.json(next);
			}
			if (
				method === "POST" &&
				url.endsWith(`/budgets/${budget.id}/dashboard/preferences/reset`)
			) {
				mutations(currentUserId, "POST", undefined);
				const reset = normalizeDashboardPreferences({}, budget.mode);
				prefsByUser.set(currentUserId, reset);
				return Response.json(reset);
			}
			const post = /\/scheduled-transactions\/([^/]+)\/post$/.exec(url);
			if (method === "POST" && post && upcoming) {
				writes(method, url, body);
				const occurrences = upcoming.occurrences.filter(
					({ scheduleId }) => scheduleId !== post[1],
				);
				upcoming = {
					...upcoming,
					totalDue: occurrences.reduce(
						(total, { expectedAmount }) => total - expectedAmount,
						0,
					),
					occurrences,
				};
				return Response.json({ transactionId: "tx-posted" });
			}
			const patch = /\/transactions\/([^/]+)$/.exec(url);
			if (method === "PATCH" && patch && recent) {
				writes(method, url, body);
				recent = {
					needsReviewCount: recent.needsReviewCount - 1,
					transactions: recent.transactions.map((row) =>
						row.id === patch[1] ? { ...row, ...body } : row,
					),
				};
				return Response.json({});
			}
			throw new Error(`Unexpected request: ${method} ${url}`);
		},
	);
	vi.stubGlobal("fetch", fetchMock);

	return {
		mutations,
		writes,
		fetchMock,
		getPrefs,
		setActiveUser(userId: string) {
			currentUserId = userId;
		},
	};
}

async function renderDashboardApp({
	budget,
	userId = "user-1",
	initialPath = `/budgets/${budget.id}/dashboard`,
	hideAmounts = false,
}: {
	budget: BudgetSummary;
	userId?: string;
	initialPath?: string;
	hideAmounts?: boolean;
}) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<HideAmountsProvider hideAmounts={hideAmounts}>
					<Outlet />
				</HideAmountsProvider>
			</QueryClientProvider>
		),
	});
	const budgetRoute = createRoute({
		getParentRoute: () => root,
		path: "budgets/$budgetId",
	});
	const router = createRouter({
		routeTree: root.addChildren([
			budgetRoute.addChildren([
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "/",
					component: () => {
						const { budgetId } = useParams({ strict: false });
						return budgetId ? (
							<BudgetLandingRedirect userId={userId} budgetId={budgetId} />
						) : null;
					},
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "dashboard",
					component: () => <DashboardShell userId={userId} budget={budget} />,
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "budget",
					component: () => <h1>Budget Grid View</h1>,
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "accounts",
					component: () => <h1>All Accounts View</h1>,
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "goals",
					component: () => <h1>Goals View</h1>,
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "investments",
					component: () => <h1>Investments View</h1>,
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "reports",
					component: () => <h1>Reports View</h1>,
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "settings",
					component: () => <h1>Settings View</h1>,
				}),
			]),
		]),
		history: createMemoryHistory({ initialEntries: [initialPath] }),
	});
	const rendered = await render(<RouterProvider router={router} />);
	return { router, client, ...rendered };
}

/** Fails on a currency figure in visible text, tooltips or accessible labels. */
function expectNoRawAmounts(container: Element) {
	expect(container.textContent).not.toMatch(/\$[\d,]+/);
	for (const element of container.querySelectorAll(
		"[title], [aria-label], [aria-valuetext]",
	)) {
		for (const attribute of ["title", "aria-label", "aria-valuetext"]) {
			expect(element.getAttribute(attribute) ?? "").not.toMatch(/\$[\d,]+/);
		}
	}
}

/** Drags one band up onto another with the pointer, as @dnd-kit sees it. */
async function dragBandOnto(dragged: string, target: string) {
	const handleEl = page
		.getByRole("button", { name: `Drag to reorder ${dragged}` })
		.element() as HTMLElement;
	const draggedBandEl = handleEl.closest("section") as HTMLElement;
	const targetBandEl = page
		.getByRole("region", { name: target })
		.element() as HTMLElement;
	targetBandEl.scrollIntoView({ block: "start" });

	const handleRect = handleEl.getBoundingClientRect();
	const targetRect = targetBandEl.getBoundingClientRect();
	const startX = handleRect.left + handleRect.width / 2;
	const startY = handleRect.top + handleRect.height / 2;
	const endX = targetRect.left + targetRect.width / 2;
	const endY = targetRect.top + 4;
	const pointer = (
		node: EventTarget,
		type: string,
		clientX: number,
		clientY: number,
	) =>
		node.dispatchEvent(
			new PointerEvent(type, {
				bubbles: true,
				cancelable: true,
				isPrimary: true,
				button: 0,
				buttons: type === "pointerup" ? 0 : 1,
				pointerId: 1,
				pointerType: "mouse",
				clientX,
				clientY,
			}),
		);

	// CI has lost this gesture before the band lifted, so repeat it until the drag
	// is active. @dnd-kit ignores a second pointerdown while one is in progress.
	await vi.waitFor(
		async () => {
			pointer(handleEl, "pointerdown", startX, startY);
			// Move past the 5px PointerSensor activation constraint
			pointer(document, "pointermove", startX, startY - 12);
			await vi.waitFor(() =>
				expect(draggedBandEl.className).toContain("ring-2"),
			);
		},
		{ timeout: 5000 },
	);

	// Move over the target band and wait until @dnd-kit displaces it before releasing
	pointer(document, "pointermove", endX, endY);
	await vi.waitFor(() =>
		expect(targetBandEl.style.transform).toMatch(/translate3d\(0px,\s*[1-9]/),
	);
	pointer(document, "pointerup", endX, endY);
}

function visibleBandTitles(): string[] {
	return Array.from(
		document.querySelectorAll<HTMLElement>("[data-dashboard-band] h2"),
	).map((el) => el.textContent?.trim() ?? "");
}

describe("DashboardShell (Variant C Focus Stream + Widget Dock)", () => {
	it("renders Zero-Based Budget Snapshot, Accounts Summary with open families, and links to Budget and All Accounts", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
		});
		const { router } = await renderDashboardApp({ budget: zeroBasedBudget });

		const budgetBand = page.getByRole("region", { name: "Budget Snapshot" });
		const accountsBand = page.getByRole("region", { name: "Accounts Summary" });

		await expect.element(budgetBand.getByText("$1,599.99")).toBeVisible();
		await expect.element(budgetBand.getByText("Ready to Assign")).toBeVisible();
		await expect.element(budgetBand.getByText("2 categories")).toBeVisible();
		await expect.element(budgetBand.getByText("1 category")).toBeVisible();
		await expect.element(budgetBand.getByText("75%")).toBeVisible();
		await expect
			.element(budgetBand.getByText("$900.00 / $1,200.00"))
			.toBeVisible();

		// Accounts Summary renders Cash, Credit Cards, Tracking and omits 0-account Loans/Investments
		await expect.element(accountsBand.getByText("$1,450.00")).toBeVisible();
		await expect.element(accountsBand.getByText("-$250.00")).toBeVisible();
		await expect.element(accountsBand.getByText("$5,000.00")).toBeVisible();
		await expect
			.element(accountsBand.getByText("Loans"))
			.not.toBeInTheDocument();
		await expect
			.element(accountsBand.getByText("Investments"))
			.not.toBeInTheDocument();

		// Quick links navigate to Budget and All Accounts
		await page.getByRole("link", { name: /Open Budget/i }).click();
		await vi.waitFor(() =>
			expect(router.state.location.pathname).toBe("/budgets/zb-1/budget"),
		);

		await router.navigate({
			to: "/budgets/$budgetId/dashboard",
			params: { budgetId: "zb-1" },
		});
		await expect.element(page.getByText("$6,200.00")).toBeVisible();
		await page.getByRole("link", { name: /All Accounts/i }).click();
		await vi.waitFor(() =>
			expect(router.state.location.pathname).toBe("/budgets/zb-1/accounts"),
		);
	});

	it("shows Loans and Investments family cards when open accounts exist in those families", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			accountsSummary: {
				totalBalance: 1_200_000,
				openAccountCount: 5,
				families: [
					{ family: "cash", label: "Cash", balance: 100_000, accountCount: 1 },
					{
						family: "credit_cards",
						label: "Credit Cards",
						balance: 0,
						accountCount: 0,
					},
					{
						family: "loans",
						label: "Loans",
						balance: -400_000,
						accountCount: 1,
					},
					{
						family: "investments",
						label: "Investments",
						balance: 1_500_000,
						accountCount: 2,
					},
					{
						family: "tracking",
						label: "Tracking",
						balance: 0,
						accountCount: 1,
					},
				],
			},
		});
		await renderDashboardApp({ budget: zeroBasedBudget });
		const accountsBand = page.getByRole("region", { name: "Accounts Summary" });
		await expect.element(accountsBand.getByText("Loans")).toBeVisible();
		await expect.element(accountsBand.getByText("-$4,000.00")).toBeVisible();
		await expect.element(accountsBand.getByText("Investments")).toBeVisible();
		await expect.element(accountsBand.getByText("$15,000.00")).toBeVisible();
	});

	it("renders Forecast Mode Budget Snapshot for both Flex Layout (with pacing tick) and Category Layout", async () => {
		createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: forecastFlexSnapshot,
		});
		const flexRender = await renderDashboardApp({ budget: forecastBudget });

		const budgetBand = page.getByRole("region", { name: "Budget Snapshot" });
		await expect.element(budgetBand.getByText("Left to Budget")).toBeVisible();
		await expect.element(budgetBand.getByText("$2,000.00")).toBeVisible();
		await expect.element(budgetBand.getByText("$5,000.00")).toBeVisible();
		await expect.element(budgetBand.getByText("$3,000.00")).toBeVisible();
		await expect
			.element(budgetBand.getByText("$400.00 / $1,000.00"))
			.toBeVisible();
		await expect
			.element(budgetBand.getByText("$600.00 Flex remaining"))
			.toBeVisible();
		await expect
			.element(budgetBand.getByLabelText("Today: Day 15 of 31"))
			.toBeVisible();

		await flexRender.unmount();

		createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: forecastCategorySnapshot,
		});
		await renderDashboardApp({ budget: forecastBudget });

		const categoryBand = page.getByRole("region", { name: "Budget Snapshot" });
		await expect
			.element(categoryBand.getByText("Category Layout"))
			.toBeVisible();
		await expect
			.element(categoryBand.getByText("$2,500.00 / $2,500.00"))
			.toBeVisible();
		await expect
			.element(categoryBand.getByText(/1 of 2 on track/))
			.toBeVisible();
		await expect.element(categoryBand.getByText(/1 over budget/)).toBeVisible();
		await expect
			.element(categoryBand.getByLabelText(/Today: Day/))
			.not.toBeInTheDocument();
	});

	it("aligns header pool, aria-valuetext, bar ratio, and remaining label when Rollover is active in Flex and Category layouts", async () => {
		const flexRolloverSnapshot: DashboardBudgetSnapshotPayload = {
			...forecastFlexSnapshot,
			flex: {
				planned: 100_000,
				actual: 40_000,
				rolloverActive: true,
				rolloverCarry: 20_000,
				remaining: 80_000,
				fixedPlanned: 200_000,
				nonMonthlyPlanned: 0,
				pacing: {
					today: "2026-03-15",
					dayOfMonth: 15,
					daysInMonth: 31,
					monthProgressPercent: 48,
				},
			},
		};
		createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: flexRolloverSnapshot,
		});
		const flexRender = await renderDashboardApp({ budget: forecastBudget });

		const flexBand = page.getByRole("region", { name: "Budget Snapshot" });
		await expect
			.element(flexBand.getByText("$400.00 / $1,200.00"))
			.toBeVisible();
		await expect
			.element(flexBand.getByText("$800.00 Flex remaining"))
			.toBeVisible();
		await expect
			.element(flexBand.getByText(/Rollover: \$200\.00/))
			.toBeVisible();
		const flexBar = flexBand.getByRole("progressbar", {
			name: "Flex Budget progress",
		});
		await expect.element(flexBar).toHaveAttribute("aria-valuenow", "33");
		await expect
			.element(flexBar)
			.toHaveAttribute("aria-valuetext", "$400.00 of $1,200.00");
		await flexRender.unmount();

		const categoryRolloverSnapshot: DashboardBudgetSnapshotPayload = {
			...forecastCategorySnapshot,
			category: {
				expensePlanned: 100_000,
				expenseActual: 40_000,
				expenseRolloverCarry: 20_000,
				expenseRemaining: 80_000,
				overBudgetCount: 0,
				onTrackCount: 2,
				totalCategoryCount: 2,
			},
		};
		createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: categoryRolloverSnapshot,
		});
		await renderDashboardApp({ budget: forecastBudget });

		const catBand = page.getByRole("region", { name: "Budget Snapshot" });
		await expect
			.element(catBand.getByText("$400.00 / $1,200.00"))
			.toBeVisible();
		await expect.element(catBand.getByText("$800.00 remaining")).toBeVisible();
		await expect
			.element(catBand.getByText(/Rollover: \$200\.00/))
			.toBeVisible();
		const catBar = catBand.getByRole("progressbar", {
			name: "Category spending progress",
		});
		await expect.element(catBar).toHaveAttribute("aria-valuenow", "33");
		await expect
			.element(catBar)
			.toHaveAttribute("aria-valuetext", "$400.00 of $1,200.00");
	});

	it.each<BudgetRole>(["owner", "editor", "viewer"])(
		"lets %s reorder bands via keyboard, toggle visibility pills, set Default Landing Tab, handle empty state, and reset defaults without dropping hidden/non-rendered widget IDs",
		async (role) => {
			const roleBudget: BudgetSummary = { ...forecastBudget, role };
			const api = createFakeDashboardApi({
				budget: roleBudget,
				budgetSnapshot: forecastFlexSnapshot,
			});
			await renderDashboardApp({ budget: roleBudget });

			await vi.waitFor(() =>
				expect(visibleBandTitles()).toEqual([
					"Budget Snapshot",
					"Accounts Summary",
				]),
			);

			// Keyboard reorder via @dnd-kit: move Accounts Summary above Budget Snapshot
			const handle = page.getByRole("button", {
				name: "Drag to reorder Accounts Summary",
			});
			await expect.element(handle).toBeEnabled();
			(handle.element() as HTMLElement).focus();
			await userEvent.keyboard(" ");
			await userEvent.keyboard("{ArrowUp}");
			await userEvent.keyboard(" ");

			await vi.waitFor(() =>
				expect(visibleBandTitles()).toEqual([
					"Accounts Summary",
					"Budget Snapshot",
				]),
			);
			// Stored widgetOrder keeps all 8 Forecast widgets intact
			expect(api.getPrefs("user-1").widgetOrder).toEqual([
				"accounts_summary",
				"net_worth",
				"cash_flow",
				"goals_progress",
				"upcoming_recurring",
				"recent_transactions",
				"budget_snapshot",
				"investments_summary",
			]);

			// Change Default Landing Tab in the Widget Dock
			await page.getByLabelText("Default Landing Tab").click();
			await page.getByRole("option", { name: "Budget" }).click();
			await vi.waitFor(() =>
				expect(api.getPrefs("user-1").defaultLandingTab).toBe("budget"),
			);

			// Toggle both widgets off in Widget Dock -> empty state appears
			await page
				.getByRole("button", { name: "Budget Snapshot", exact: true })
				.click();
			await vi.waitFor(() =>
				expect(visibleBandTitles()).toEqual(["Accounts Summary"]),
			);
			await page
				.getByRole("button", { name: "Accounts Summary", exact: true })
				.click();
			await expect
				.element(page.getByText(/All widgets are hidden/i))
				.toBeVisible();

			// Collapse and re-open Widget Dock
			await page.getByRole("button", { name: /Hide Widget Dock/i }).click();
			await expect
				.element(page.getByRole("region", { name: "Widget Dock" }))
				.not.toBeInTheDocument();
			await page
				.getByRole("button", { name: /Widget Dock/i })
				.first()
				.click();
			await expect
				.element(page.getByRole("region", { name: "Widget Dock" }))
				.toBeVisible();

			// Reset Mode Defaults restores both widgets, default order, and auto landing tab
			await page
				.getByRole("button", { name: /Reset Mode Defaults/i })
				.first()
				.click();
			await vi.waitFor(() =>
				expect(visibleBandTitles()).toEqual([
					"Budget Snapshot",
					"Accounts Summary",
				]),
			);
			expect(api.getPrefs("user-1")).toEqual(
				normalizeDashboardPreferences(
					{
						defaultLandingTab: "auto",
						widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast],
						hiddenWidgetIds: [],
					},
					"forecast",
				),
			);
		},
	);

	it("supports pointer drag reordering via @dnd-kit without dropping non-rendered widget IDs", async () => {
		const api = createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: forecastFlexSnapshot,
		});
		await renderDashboardApp({ budget: forecastBudget });

		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual([
				"Budget Snapshot",
				"Accounts Summary",
			]),
		);

		await dragBandOnto("Accounts Summary", "Budget Snapshot");

		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual([
				"Accounts Summary",
				"Budget Snapshot",
			]),
		);
		expect(api.getPrefs("user-1").widgetOrder).toHaveLength(8);
		expect(api.getPrefs("user-1").widgetOrder[0]).toBe("accounts_summary");
	});

	it("masks every monetary figure, KPI, pacing subtitle, tooltip, and progress-bar fill when Hide Amounts is enabled", async () => {
		for (const scenario of [
			{
				budget: zeroBasedBudget,
				snapshot: zeroBasedSnapshot,
				expectPacingTick: false,
			},
			{
				budget: forecastBudget,
				snapshot: forecastFlexSnapshot,
				expectPacingTick: true,
			},
			{
				budget: forecastBudget,
				snapshot: forecastCategorySnapshot,
				expectPacingTick: false,
			},
		]) {
			createFakeDashboardApi({
				budget: scenario.budget,
				budgetSnapshot: scenario.snapshot,
			});
			const rendered = await renderDashboardApp({
				budget: scenario.budget,
				hideAmounts: true,
			});

			await expect.element(page.getByText(AMOUNT_MASK).first()).toBeVisible();

			// Zero raw currency figures anywhere in visible text, tooltips, or accessible labels
			const fullText = rendered.container.textContent ?? "";
			expect(fullText).not.toMatch(/\$[\d,]+/);
			for (const el of rendered.container.querySelectorAll(
				"[title], [aria-label], [aria-valuetext]",
			)) {
				for (const attr of ["title", "aria-label", "aria-valuetext"]) {
					const val = el.getAttribute(attr);
					if (val) expect(val).not.toMatch(/\$[\d,]+/);
				}
			}

			// Progress bars must not leak hidden ratios via aria-valuenow or fill bar width
			const progressBars = rendered.container.querySelectorAll<HTMLElement>(
				'[role="progressbar"]',
			);
			expect(progressBars.length).toBeGreaterThan(0);
			for (const bar of progressBars) {
				expect(bar.getAttribute("aria-valuenow")).toBeNull();
				expect(bar.children.length).toBe(0);
				expect(bar.style.width).toBe("");
			}

			if (scenario.expectPacingTick) {
				await expect
					.element(page.getByLabelText("Today: Day 15 of 31"))
					.toBeVisible();
			}

			await rendered.unmount();
		}
	});

	it("completes the worked acceptance example (T1 + T2) across Owner and Viewer", async () => {
		const checkingOnlyAccounts: DashboardAccountsSummaryPayload = {
			totalBalance: 250_000,
			openAccountCount: 1,
			families: [
				{ family: "cash", label: "Cash", balance: 250_000, accountCount: 1 },
				{
					family: "credit_cards",
					label: "Credit Cards",
					balance: 0,
					accountCount: 0,
				},
				{ family: "loans", label: "Loans", balance: 0, accountCount: 0 },
				{
					family: "investments",
					label: "Investments",
					balance: 0,
					accountCount: 0,
				},
				{ family: "tracking", label: "Tracking", balance: 0, accountCount: 0 },
			],
		};

		const api = createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: forecastFlexSnapshot,
			accountsSummary: checkingOnlyAccounts,
			activeUserId: "viewer-1",
			initialPrefsByUser: {
				"viewer-1": normalizeDashboardPreferences(
					{ defaultLandingTab: "budget" },
					"forecast",
				),
			},
		});

		// Viewer visits Dashboard, drags Accounts Summary above Budget Snapshot, and hides Budget Snapshot
		const viewerBudget: BudgetSummary = { ...forecastBudget, role: "viewer" };
		const viewerDash = await renderDashboardApp({
			budget: viewerBudget,
			userId: "viewer-1",
			initialPath: "/budgets/fc-1/dashboard",
		});
		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual([
				"Budget Snapshot",
				"Accounts Summary",
			]),
		);

		const handle = page.getByRole("button", {
			name: "Drag to reorder Accounts Summary",
		});
		(handle.element() as HTMLElement).focus();
		await userEvent.keyboard(" ");
		await userEvent.keyboard("{ArrowUp}");
		await userEvent.keyboard(" ");
		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual([
				"Accounts Summary",
				"Budget Snapshot",
			]),
		);

		await page
			.getByRole("button", { name: "Budget Snapshot", exact: true })
			.click();
		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual(["Accounts Summary"]),
		);
		await expect
			.element(
				page.getByRole("button", { name: "Budget Snapshot", exact: true }),
			)
			.toHaveAttribute("aria-pressed", "false");
		await viewerDash.unmount();

		// Opening /budgets/fc-1 as Owner redirects to Dashboard showing Budget Snapshot above Accounts Summary
		api.setActiveUser("owner-1");
		const ownerLanding = await renderDashboardApp({
			budget: forecastBudget,
			userId: "owner-1",
			initialPath: "/budgets/fc-1",
		});
		await vi.waitFor(() =>
			expect(ownerLanding.router.state.location.pathname).toBe(
				"/budgets/fc-1/dashboard",
			),
		);
		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual([
				"Budget Snapshot",
				"Accounts Summary",
			]),
		);
		await expect
			.element(page.getByText("$600.00 Flex remaining"))
			.toBeVisible();
		await expect
			.element(page.getByLabelText("Today: Day 15 of 31"))
			.toBeVisible();
		await expect.element(page.getByText("$2,500.00").first()).toBeVisible();
		await ownerLanding.unmount();

		// Opening /budgets/fc-1 as Viewer redirects to Budget; navigating to Dashboard shows Accounts Summary first with Budget Snapshot toggled off
		api.setActiveUser("viewer-1");
		const viewerLanding = await renderDashboardApp({
			budget: viewerBudget,
			userId: "viewer-1",
			initialPath: "/budgets/fc-1",
		});
		await vi.waitFor(() =>
			expect(viewerLanding.router.state.location.pathname).toBe(
				"/budgets/fc-1/budget",
			),
		);
		await viewerLanding.router.navigate({
			to: "/budgets/$budgetId/dashboard",
			params: { budgetId: "fc-1" },
		});
		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual(["Accounts Summary"]),
		);
		await expect
			.element(
				page.getByRole("button", { name: "Budget Snapshot", exact: true }),
			)
			.toHaveAttribute("aria-pressed", "false");
	});

	it("shows the Net Worth Trend with its change, account families and sparkline, and opens the Net Worth report", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			netWorth: netWorthPayload,
		});
		const { router } = await renderDashboardApp({ budget: zeroBasedBudget });
		const band = page.getByRole("region", { name: "Net Worth Trend" });

		await expect.element(band.getByText("$204,800.00").first()).toBeVisible();
		await expect
			.element(band.getByText("+$1,000.00 (+0.5%) since end of Jan 2026"))
			.toBeVisible();
		await expect.element(band.getByText("Credit Cards")).toBeVisible();
		await expect.element(band.getByText("-$1,200.00")).toBeVisible();
		await expect.element(band.getByText("$200,000.00")).toBeVisible();
		await expect
			.element(
				band.getByRole("img", {
					name: "Net Worth, Jan 2026 to Today: $203,800.00 to $204,800.00",
				}),
			)
			.toBeVisible();
		await expect
			.element(band.getByRole("img", { name: "Feb 2026: $202,800.00" }))
			.toHaveAttribute("title", "Feb 2026: $202,800.00");

		await band.getByRole("link", { name: "Net Worth report" }).click();
		await vi.waitFor(() =>
			expect(router.state.location.pathname).toBe("/budgets/zb-1/reports"),
		);
		expect(router.state.location.search).toEqual({ report: "net_worth" });
	});

	it("shows this month's Cash Flow with bars scaled to the largest month", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			cashFlow: cashFlowPayload,
		});
		await renderDashboardApp({ budget: zeroBasedBudget });
		const band = page.getByRole("region", {
			name: "Cash Flow / Spending Trend",
		});

		await expect.element(band.getByText("+$2,000.00")).toBeVisible();
		await expect.element(band.getByText("$6,000.00").first()).toBeVisible();
		await expect.element(band.getByText("$4,000.00")).toBeVisible();
		await expect.element(band.getByText("33.3%")).toBeVisible();
		const bar = (name: string) =>
			band.getByRole("img", { name }).element() as HTMLElement;
		expect(bar("Income, Mar 2026: $6,000.00").title).toBe(
			"Income, Mar 2026: $6,000.00",
		);
		const height = (name: string) =>
			(bar(name).firstElementChild as HTMLElement).style.height;
		expect(height("Income, Mar 2026: $6,000.00")).toBe("100%");
		expect(height("Expenses, Feb 2026: $4,500.00")).toBe("75%");
		expect(height("Income, Feb 2026: $3,000.00")).toBe("50%");
	});

	it.each([
		{ width: 390, hideAmounts: false, lines: 2 },
		{ width: 390, hideAmounts: true, lines: 2 },
		{ width: 1280, hideAmounts: false, lines: 1 },
		{ width: 1280, hideAmounts: true, lines: 1 },
	])(
		"sets every Cash Flow month label apart on $lines line(s) at $width px, Hide Amounts $hideAmounts",
		async ({ width, hideAmounts, lines }) => {
			await page.viewport(width, 896);
			onTestFinished(() => page.viewport(414, 896));
			const months = [
				["2025-10", "Oct 2025"],
				["2025-11", "Nov 2025"],
				["2025-12", "Dec 2025"],
				["2026-01", "Jan 2026"],
				["2026-02", "Feb 2026"],
				["2026-03", "Mar 2026"],
			] as const;
			createFakeDashboardApi({
				budget: zeroBasedBudget,
				budgetSnapshot: zeroBasedSnapshot,
				cashFlow: {
					...cashFlowPayload,
					months: months.map(([month]) => ({
						month,
						income: 600_000,
						expenses: 400_000,
						net: 200_000,
					})),
				},
			});
			await renderDashboardApp({ budget: zeroBasedBudget, hideAmounts });
			const band = page.getByRole("region", {
				name: "Cash Flow / Spending Trend",
			});
			await expect
				.element(band.getByText("Oct 2025", { exact: true }))
				.toBeVisible();

			// One box for each line of text the label takes.
			const labels = months.map(([, label]) => {
				const range = document.createRange();
				range.selectNodeContents(
					band.getByText(label, { exact: true }).element(),
				);
				return Array.from(range.getClientRects());
			});

			expect(labels.map((boxes) => boxes.length)).toEqual(
				months.map(() => lines),
			);
			for (let next = 1; next < labels.length; next++) {
				const gap =
					Math.min(...labels[next].map((box) => box.left)) -
					Math.max(...labels[next - 1].map((box) => box.right));
				expect(gap).toBeGreaterThanOrEqual(8);
			}
		},
	);

	it("completes the worked acceptance example (T2 + T3): hides Net Worth Trend and masks every figure, keeping Cash Flow's shape", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			netWorth: netWorthPayload,
			cashFlow: cashFlowPayload,
			initialPrefsByUser: {
				"user-1": normalizeDashboardPreferences(
					{ hiddenWidgetIds: ["net_worth"] },
					"zero_based",
				),
			},
		});
		const { router, container } = await renderDashboardApp({
			budget: zeroBasedBudget,
			hideAmounts: true,
		});
		const band = page.getByRole("region", {
			name: "Cash Flow / Spending Trend",
		});

		await expect.element(band.getByText("33.3%")).toBeVisible();
		await expect.element(band.getByText("Mar 2026").first()).toBeVisible();
		await expect
			.element(page.getByRole("region", { name: "Net Worth Trend" }))
			.not.toBeInTheDocument();
		const bar = band
			.getByRole("img", { name: `Income, Feb 2026: ${AMOUNT_MASK}` })
			.element() as HTMLElement;
		expect(bar.title).toBe(`Income, Feb 2026: ${AMOUNT_MASK}`);
		expect((bar.firstElementChild as HTMLElement).style.height).toBe("50%");
		expectNoRawAmounts(container);

		await band.getByRole("link", { name: "Income vs. Expense report" }).click();
		await vi.waitFor(() =>
			expect(router.state.location.pathname).toBe("/budgets/zb-1/reports"),
		);
		expect(router.state.location.search).toEqual({ report: "income_expense" });
	});

	it("masks the Net Worth Trend's amounts and change, keeping its line and months", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			netWorth: netWorthPayload,
		});
		const { container } = await renderDashboardApp({
			budget: zeroBasedBudget,
			hideAmounts: true,
		});
		const band = page.getByRole("region", { name: "Net Worth Trend" });

		await expect
			.element(band.getByText(`${AMOUNT_MASK} since end of Jan 2026`))
			.toBeVisible();
		await expect
			.element(band.getByText("Jan 2026", { exact: true }))
			.toBeVisible();
		await expect
			.element(band.getByRole("img", { name: `Feb 2026: ${AMOUNT_MASK}` }))
			.toBeVisible();
		expect(band.element().textContent).not.toContain("%");
		expect(
			band.element().querySelector("polyline")?.getAttribute("points"),
		).toContain(",100 ");
		expectNoRawAmounts(container);
	});
});

describe("Dashboard activity bands", () => {
	const upcomingBand = () =>
		page.getByRole("region", { name: "Upcoming Recurring" });
	const recentBand = () =>
		page.getByRole("region", { name: "Recent Transactions" });
	const { innerWidth, innerHeight } = window;
	afterEach(() => page.viewport(innerWidth, innerHeight));

	function stubActivity(budget: BudgetSummary) {
		return createFakeDashboardApi({
			budget,
			budgetSnapshot: zeroBasedSnapshot,
			upcomingRecurring: upcomingPayload,
			recentTransactions: recentPayload,
		});
	}

	it("shows an Editor the due schedules and recent rows, with Enter Now and Mark Reviewed refreshing them", async () => {
		const budget: BudgetSummary = { ...zeroBasedBudget, role: "editor" };
		const api = stubActivity(budget);
		const { router } = await renderDashboardApp({ budget });

		const upcoming = upcomingBand();
		await expect.element(upcoming.getByText("$1,580.00")).toBeVisible();
		await expect.element(upcoming.getByText("Missed / Past due")).toBeVisible();
		await expect.element(upcoming.getByText("Upcoming / Due")).toBeVisible();
		await expect
			.element(upcoming.getByRole("link", { name: /Recurring/ }))
			.toHaveAttribute("href", "/budgets/zb-1/recurring");

		const recent = recentBand();
		await expect.element(recent.getByText("Market")).toBeVisible();
		await expect.element(recent.getByText("-$45.00")).toBeVisible();
		await expect.element(recent.getByText(/Groceries/)).toBeVisible();
		await expect
			.element(recent.getByRole("link", { name: "1 Needs Review" }))
			.toHaveAttribute(
				"href",
				"/budgets/zb-1/accounts?reviewStatus=needs_review",
			);

		await recent
			.getByRole("button", { name: "Mark transaction Market as reviewed" })
			.click();
		await expect
			.element(recent.getByRole("link", { name: "0 Needs Review" }))
			.toBeVisible();
		await expect.element(recent.getByText("Reviewed")).toBeVisible();
		await expect
			.element(recent.getByRole("button", { name: /as reviewed/ }))
			.not.toBeInTheDocument();
		expect(api.writes).toHaveBeenLastCalledWith(
			"PATCH",
			"/api/budgets/zb-1/transactions/tx-market",
			{ reviewStatus: "reviewed" },
		);

		await upcoming
			.getByRole("button", { name: "Enter Now Rent on Fri, Mar 20" })
			.click();
		await expect.element(upcoming.getByText("$80.00").first()).toBeVisible();
		await expect.element(upcoming.getByText("Rent")).not.toBeInTheDocument();
		expect(api.writes).toHaveBeenLastCalledWith(
			"POST",
			"/api/budgets/zb-1/scheduled-transactions/rent/post",
			{ occurrenceDate: "2026-03-20" },
		);

		await recent.getByRole("link", { name: "0 Needs Review" }).click();
		await vi.waitFor(() =>
			expect(router.state.location.href).toBe(
				"/budgets/zb-1/accounts?reviewStatus=needs_review",
			),
		);
	});

	it("shows a Viewer the same data with no write actions, and still lets them hide the bands", async () => {
		const budget: BudgetSummary = { ...zeroBasedBudget, role: "viewer" };
		stubActivity(budget);
		await renderDashboardApp({ budget });

		await expect.element(upcomingBand().getByText("$1,580.00")).toBeVisible();
		await expect.element(recentBand().getByText("Market")).toBeVisible();
		await expect
			.element(recentBand().getByRole("link", { name: "1 Needs Review" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /Enter Now/ }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: /as reviewed/ }))
			.not.toBeInTheDocument();

		await page.getByRole("button", { name: "Hide Upcoming Recurring" }).click();
		await expect.element(upcomingBand()).not.toBeInTheDocument();
	});

	it("offers no Enter Now for an occurrence posting to a closed account", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			upcomingRecurring: {
				...upcomingPayload,
				occurrences: upcomingPayload.occurrences.map((occurrence) => ({
					...occurrence,
					cannotPost: occurrence.scheduleId === "rent",
				})),
			},
			recentTransactions: recentPayload,
		});
		await renderDashboardApp({ budget: zeroBasedBudget });

		await expect
			.element(
				upcomingBand().getByRole("button", { name: /^Enter Now Internet/ }),
			)
			.toBeVisible();
		await expect.element(upcomingBand().getByText("Rent")).toBeVisible();
		await expect
			.element(upcomingBand().getByRole("button", { name: /^Enter Now Rent/ }))
			.not.toBeInTheDocument();
	});

	it("says a schedule needs a Category in place of Enter Now", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			upcomingRecurring: {
				...upcomingPayload,
				occurrences: upcomingPayload.occurrences.map((occurrence) => ({
					...occurrence,
					needsCategory: occurrence.scheduleId === "rent",
				})),
			},
			recentTransactions: recentPayload,
		});
		await renderDashboardApp({ budget: zeroBasedBudget });

		await expect
			.element(
				upcomingBand().getByText(
					"Add a Category to this schedule to Enter Now",
				),
			)
			.toBeVisible();
		await expect
			.element(upcomingBand().getByRole("button", { name: /^Enter Now Rent/ }))
			.not.toBeInTheDocument();
		await expect
			.element(
				upcomingBand().getByRole("button", { name: /^Enter Now Internet/ }),
			)
			.toBeVisible();
	});

	it("masks every amount and locks Enter Now while Hide Amounts is on", async () => {
		stubActivity(zeroBasedBudget);
		await renderDashboardApp({ budget: zeroBasedBudget, hideAmounts: true });

		await expect.element(recentBand().getByText("Market")).toBeVisible();
		await expect.element(upcomingBand().getByText("Internet")).toBeVisible();
		expectNoRawAmounts(upcomingBand().element());
		expectNoRawAmounts(recentBand().element());
		expect(
			upcomingBand().element().textContent?.split(AMOUNT_MASK),
		).toHaveLength(4);
		await expect
			.element(page.getByRole("button", { name: /Enter Now/ }))
			.not.toBeInTheDocument();
		// Reviewing changes no amount, so it stays available.
		await expect
			.element(page.getByRole("button", { name: /as reviewed/ }))
			.toBeVisible();
	});

	it("shows each schedule's payee, account and category in full at desktop width", async () => {
		// The content width the app leaves beside its sidebar at 1280x800.
		await page.viewport(976, 800);
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			upcomingRecurring: {
				through: "2026-04-14",
				totalDue: 190_400,
				occurrences: [
					makeOccurrence({
						scheduleId: "rent",
						dueDate: "2026-03-01",
						payeeName: "Parkside Apartments",
						accountName: "Everyday Checking",
						categoryName: "Rent",
						expectedAmount: -185_000,
						status: "missed",
					}),
					makeOccurrence({
						scheduleId: "internet",
						dueDate: "2026-03-14",
						payeeName: "Fibre Internet",
						accountName: "Everyday Checking",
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
				],
			},
		});
		await renderDashboardApp({ budget: zeroBasedBudget });

		const upcoming = upcomingBand();
		for (const text of [
			"Parkside Apartments",
			"Everyday Checking · Rent",
			"Fibre Internet",
			"Everyday Checking · Utilities",
		]) {
			await expect.element(upcoming.getByText(text)).toBeVisible();
			const element = upcoming.getByText(text).element();
			expect(element.scrollWidth, text).toBeLessThanOrEqual(
				element.clientWidth,
			);
		}

		// Enter Now shares its line with the status badge, not one of its own.
		const badge = upcoming
			.getByText("Missed / Past due")
			.element()
			.getBoundingClientRect();
		const enterNow = upcoming
			.getByRole("button", { name: /^Enter Now Parkside/ })
			.element()
			.getBoundingClientRect();
		expect(enterNow.top).toBeLessThan(badge.bottom);
		expect(enterNow.bottom).toBeGreaterThan(badge.top);
	});

	it("opens All Accounts from the reviewStatus search param with the Needs Review filter active", async () => {
		const { transactionListRequests } = stubRegisterApi("editor", []);
		const root = createRootRoute({
			component: () => (
				<QueryClientProvider
					client={
						new QueryClient({
							defaultOptions: { queries: { retry: false } },
						})
					}
				>
					<TooltipProvider>
						<Outlet />
					</TooltipProvider>
				</QueryClientProvider>
			),
		});
		const accounts = AccountsRoute.update({
			id: "/budgets/$budgetId/accounts/",
			path: "/budgets/$budgetId/accounts",
			getParentRoute: () => root,
		} as never);
		const router = createRouter({
			routeTree: root.addChildren([accounts]),
			history: createMemoryHistory({
				initialEntries: [
					"/budgets/budget-1/accounts?reviewStatus=needs_review",
				],
			}),
		});
		await render(<RouterProvider router={router} />);

		const pill = page
			.getByRole("group", { name: "Quick status filters" })
			.getByRole("button", { name: "Needs Review", exact: true });
		await expect.element(pill).toHaveAttribute("aria-pressed", "true");
		await vi.waitFor(() =>
			expect(transactionListRequests.at(-1)).toContain(
				"reviewStatus=needs_review",
			),
		);
	});
});

const goalsPayload: DashboardGoalsProgressPayload = {
	goals: [
		{
			id: "emergency",
			name: "Emergency Fund",
			kind: "save_up",
			monthlyPlanned: 50_000,
			status: "on_track",
			funding: { funded: 300_000, target: 1_000_000, progressPct: 30 },
			payDown: null,
			overAllocated: false,
		},
		{
			id: "car",
			name: "Car Loan",
			kind: "pay_down",
			monthlyPlanned: 40_000,
			status: "at_risk",
			funding: { funded: 200_000, target: 800_000, progressPct: 25 },
			payDown: null,
			overAllocated: true,
		},
	],
};

const investmentsPayload: DashboardInvestmentsSummaryPayload = {
	openAccountCount: 1,
	totalValue: 14_281_000,
	totalUnrealizedGainLoss: 194_000,
	totalUnrealizedGainLossPercent: "1.38",
	allocation: [
		{
			assetClass: "us_equity",
			label: "Equities",
			marketValue: 9_996_700,
			percentage: "70.00",
		},
		{
			assetClass: "fixed_income",
			label: "Bonds",
			marketValue: 4_284_300,
			percentage: "30.00",
		},
	],
};

describe("Dashboard Goals Progress and Investments Summary bands", () => {
	const goalsBand = () =>
		page.getByRole("region", { name: "Goals Progress", exact: true });
	const investmentsBand = () =>
		page.getByRole("region", { name: "Investments Summary", exact: true });

	it("completes the worked acceptance example (T2 + T5) on the Forecast Budget: Cash Flow dragged above Goals Progress", async () => {
		const stored: DashboardWidgetId[] = [
			"budget_snapshot",
			"goals_progress",
			"cash_flow",
			"investments_summary",
		];
		const api = createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: forecastFlexSnapshot,
			cashFlow: cashFlowPayload,
			goalsProgress: goalsPayload,
			initialPrefsByUser: {
				"user-1": normalizeDashboardPreferences(
					{
						widgetOrder: [
							...stored,
							"net_worth",
							"upcoming_recurring",
							"recent_transactions",
							"accounts_summary",
						],
						hiddenWidgetIds: ["accounts_summary"],
					},
					"forecast",
				),
			},
		});
		const { router } = await renderDashboardApp({ budget: forecastBudget });
		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual([
				"Budget Snapshot",
				"Goals Progress",
				"Cash Flow / Spending Trend",
			]),
		);

		await dragBandOnto("Cash Flow / Spending Trend", "Goals Progress");
		await vi.waitFor(() =>
			expect(visibleBandTitles()).toEqual([
				"Budget Snapshot",
				"Cash Flow / Spending Trend",
				"Goals Progress",
			]),
		);
		await vi.waitFor(() =>
			expect(api.getPrefs("user-1").widgetOrder.slice(0, 4)).toEqual([
				"budget_snapshot",
				"cash_flow",
				"goals_progress",
				"investments_summary",
			]),
		);

		const emergency = goalsBand().getByRole("listitem", {
			name: "Emergency Fund",
		});
		await expect.element(emergency.getByText("On track")).toBeVisible();
		await expect
			.element(emergency.getByText("$3,000.00 of $10,000.00"))
			.toBeVisible();
		await expect.element(emergency.getByText("$500.00/mo")).toBeVisible();
		await expect
			.element(emergency.getByRole("progressbar"))
			.toHaveAttribute("aria-valuenow", "30");
		const car = goalsBand().getByRole("listitem", { name: "Car Loan" });
		await expect.element(car.getByText("At risk")).toBeVisible();
		await expect.element(car.getByText("Over-allocated")).toBeVisible();

		await expect.element(investmentsBand()).not.toBeInTheDocument();
		await expect
			.element(
				page
					.getByRole("region", { name: "Widget Dock" })
					.getByText("Investments Summary"),
			)
			.not.toBeInTheDocument();

		await userEvent.click(
			goalsBand().getByRole("link", { name: "Review allocations" }),
		);
		await expect
			.element(page.getByRole("heading", { name: "Goals View" }))
			.toBeVisible();
		expect(router.state.location.pathname).toBe("/budgets/fc-1/goals");
	});

	it("completes the worked acceptance example (T2 + T5) on the Zero-Based Budget: the portfolio, then masked", async () => {
		createFakeDashboardApi({
			budget: zeroBasedBudget,
			budgetSnapshot: zeroBasedSnapshot,
			investmentsSummary: investmentsPayload,
		});
		const shown = await renderDashboardApp({ budget: zeroBasedBudget });

		const band = investmentsBand();
		await expect.element(band.getByText("$142,810.00")).toBeVisible();
		await expect.element(band.getByText("+$1,940.00 (+1.38%)")).toBeVisible();
		await expect.element(band.getByText("70.00%")).toBeVisible();
		await expect
			.element(band.getByRole("img", { name: "Bonds: $42,843.00 (30.00%)" }))
			.toBeVisible();
		await expect.element(goalsBand()).not.toBeInTheDocument();
		await shown.unmount();

		const masked = await renderDashboardApp({
			budget: zeroBasedBudget,
			hideAmounts: true,
		});
		await expect
			.element(band.getByRole("img", { name: `Bonds: ${AMOUNT_MASK}` }))
			.toHaveAttribute("title", `Bonds: ${AMOUNT_MASK}`);
		expectNoRawAmounts(masked.container);
		expect(masked.container.textContent).not.toMatch(/\d%/);

		await userEvent.click(band.getByRole("link", { name: "All Investments" }));
		await expect
			.element(page.getByRole("heading", { name: "Investments View" }))
			.toBeVisible();
	});

	it("shows what a Pay Down Goal still owes, and masks every Goal amount and progress fill", async () => {
		const payDownPayload: DashboardGoalsProgressPayload = {
			goals: [
				goalsPayload.goals[0],
				{
					id: "visa",
					name: "Visa Payoff",
					kind: "pay_down",
					monthlyPlanned: 10_000,
					status: "at_risk",
					funding: null,
					payDown: {
						liabilities: [
							{
								accountId: "card",
								accountName: "Visa",
								accountType: "credit_card",
								debtBalance: 1_000_000,
								aprBasisPoints: 3_600,
								minimumPayment: 10_000,
								monthlyEscrowFees: 0,
								trackingPath: "pay_down_goal",
								expenseCategoryId: null,
								expenseCategoryName: null,
								hasLoanProfile: false,
								ineligibleReason: null,
							},
						],
						projection: {
							combinedDebtBalance: 1_000_000,
							combinedMinimumPayment: 10_000,
							payoffMonths: null,
							payoffMonth: null,
							totalInterest: null,
							negativeAmortization: true,
						},
					},
					overAllocated: false,
				},
			],
		};
		createFakeDashboardApi({
			budget: forecastBudget,
			budgetSnapshot: forecastFlexSnapshot,
			goalsProgress: payDownPayload,
		});
		const shown = await renderDashboardApp({ budget: forecastBudget });

		const visa = goalsBand().getByRole("listitem", { name: "Visa Payoff" });
		await expect.element(visa.getByText("$10,000.00 left")).toBeVisible();
		await expect.element(visa.getByText("No payoff date")).toBeVisible();
		await expect
			.element(goalsBand().getByRole("link", { name: "Review allocations" }))
			.not.toBeInTheDocument();
		await shown.unmount();

		const masked = await renderDashboardApp({
			budget: forecastBudget,
			hideAmounts: true,
		});
		await expect.element(visa.getByText(`${AMOUNT_MASK} left`)).toBeVisible();
		const band = goalsBand().element();
		expectNoRawAmounts(masked.container);
		expect(band.textContent).not.toMatch(/\d%/);
		const bar = band.querySelector('[role="progressbar"]');
		expect(bar?.getAttribute("aria-valuenow")).toBeNull();
		expect(bar?.children.length).toBe(0);
	});
});
