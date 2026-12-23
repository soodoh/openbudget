import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { GoalsPage } from "@/components/goals/goals-page";
import type { GoalLiabilityTrackingPath } from "@/lib/contracts/common";
import {
	type GoalLiabilityDto,
	type GoalListResponse,
	isTrackedByGoal,
	type LiabilityTerms,
	type PayDownGoalDto,
	type ResolveDoubleCountInput,
	type SetLiabilityTrackingInput,
} from "@/lib/contracts/goals";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { computePayDownProjection } from "@/lib/planning/pay-down-projection";

const BUDGET_ID = "fc";
const MONTH = currentBudgetMonth("UTC");
const API = `/api/budgets/${BUDGET_ID}`;

const MORTGAGE: GoalLiabilityDto = {
	accountId: "a-mortgage",
	accountName: "Home Mortgage",
	accountType: "other_liability",
	debtBalance: 28_450_000,
	trackingPath: "pay_down_goal",
	expenseCategoryId: "c-mortgage",
	expenseCategoryName: "Mortgage & Housing",
	aprBasisPoints: 625,
	minimumPayment: 218_000,
	monthlyEscrowFees: 42_000,
	hasLoanProfile: false,
	ineligibleReason: null,
};
const CARD: GoalLiabilityDto = {
	...MORTGAGE,
	accountId: "a-card",
	accountName: "Sapphire",
	accountType: "credit_card",
	debtBalance: 400_000,
	expenseCategoryId: null,
	expenseCategoryName: null,
	aprBasisPoints: 2199,
	minimumPayment: 12_000,
	monthlyEscrowFees: 0,
};

interface GoalState {
	id: string;
	name: string;
	monthlyPlanned: number;
	liabilities: GoalLiabilityDto[];
}

/**
 * A fake Goals API for one Forecast Budget with the issue's worked example:
 * $10,000 Expected Income, $4,500 of other expenses, and a mortgage Category
 * with `categoryPlanned`. A liability is in conflict while a Goal tracks it and
 * its Category has Planned.
 */
function stubPayDownApi({
	goals: initial,
	categoryPlanned = 218_000,
	resolveError,
	loanTerms = null,
	cardTerms = null,
}: {
	goals: GoalState[];
	/** The card's saved terms, once it has them. */
	cardTerms?: LiabilityTerms | null;
	/** The mortgage's Loan Account terms, once it is one. */
	loanTerms?: LiabilityTerms | null;
	categoryPlanned?: number;
	resolveError?: string;
}) {
	let goals = initial;
	let planned = categoryPlanned;
	const writes: { method: string; path: string; body: unknown }[] = [];

	const conflicts = () =>
		goals.flatMap((goal) =>
			goal.liabilities
				.filter((row) => isTrackedByGoal(row) && row.expenseCategoryId)
				.filter(() => planned > 0)
				.map(({ accountId, accountName }) => ({
					goalId: goal.id,
					goalName: goal.name,
					accountId,
					accountName,
					month: MONTH,
					categories: [
						{
							categoryId: "c-mortgage",
							categoryName: "Mortgage & Housing",
							planned,
						},
					],
				})),
		);
	const plannedGoals = () =>
		goals.reduce((sum, { monthlyPlanned }) => sum + monthlyPlanned, 0);

	function goalDto(goal: GoalState, sortOrder: number): PayDownGoalDto {
		return {
			...goal,
			budgetId: BUDGET_ID,
			kind: "pay_down",
			sortOrder,
			isCompleted: false,
			isArchived: false,
			createdAt: "2026-05-01T00:00:00.000Z",
			updatedAt: "2026-05-01T00:00:00.000Z",
			hasDoubleCountConflict: conflicts().some(
				({ goalId }) => goalId === goal.id,
			),
			projection: computePayDownProjection({
				debts: goal.liabilities.filter(isTrackedByGoal),
				monthlyPlanned: goal.monthlyPlanned,
				currentMonth: MONTH,
			}),
		};
	}

	function track(
		goalId: string,
		accountId: string,
		trackingPath: GoalLiabilityTrackingPath,
	) {
		if (trackingPath === "pay_down_goal") planned = 0;
		goals = goals.map((goal) => {
			if (goal.id !== goalId) return goal;
			const liabilities = goal.liabilities.map((row) =>
				row.accountId === accountId ? { ...row, trackingPath } : row,
			);
			return {
				...goal,
				liabilities,
				monthlyPlanned: liabilities
					.filter(isTrackedByGoal)
					.reduce((sum, { minimumPayment }) => sum + minimumPayment, 0),
			};
		});
	}

	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const path = url.slice(API.length);
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			if (method !== "GET") writes.push({ method, path, body });

			if (path === "/goals" && method === "GET") {
				return Response.json({
					goals: goals.map(goalDto),
					totalPlannedGoals: plannedGoals(),
					accountAllocations: [],
					liabilityAccounts: [MORTGAGE, CARD].map((row) => ({
						accountId: row.accountId,
						accountName: row.accountName,
						accountType: row.accountType,
						debtBalance: row.debtBalance,
						loanTerms: row === MORTGAGE ? loanTerms : cardTerms,
					})),
					doubleCountConflicts: conflicts(),
				} satisfies GoalListResponse);
			}
			if (path === "/goals" && method === "POST") {
				const created: GoalState = {
					id: "created",
					name: body.name,
					monthlyPlanned: body.monthlyPlanned,
					liabilities: [CARD],
				};
				goals = [...goals, created];
				return Response.json(goalDto(created, goals.length), { status: 201 });
			}
			if (path.startsWith("/forecast/month")) {
				const plannedExpenses = 450_000 + planned;
				return Response.json({
					month: MONTH,
					layout: "category",
					rows: [],
					hiddenActiveCategories: [],
					uncategorized: { inflow: 0, outflow: 0 },
					totals: {
						expectedIncome: 1_000_000,
						plannedExpenses,
						plannedGoals: plannedGoals(),
						leftToBudget: 1_000_000 - plannedExpenses - plannedGoals(),
						actualIncome: 0,
						actualExpenses: 0,
						actualCashFlow: 0,
					},
				});
			}
			if (path === "/forecast/structure") {
				return Response.json({
					groups: [
						{
							id: "g-housing",
							name: "Housing",
							kind: "expense",
							categories: [
								{
									id: "c-mortgage",
									name: "Mortgage & Housing",
									isHidden: false,
								},
							],
						},
					],
				});
			}
			const liability =
				/^\/goals\/([^/]+)\/liabilities\/([^/]+)\/(tracking|resolve)$/.exec(
					path,
				);
			if (liability) {
				const [, goalId, accountId, action] = liability;
				if (action === "tracking") {
					const { trackingPath } = body as SetLiabilityTrackingInput;
					track(goalId, accountId, trackingPath);
				} else {
					if (resolveError) {
						planned = 0;
						return Response.json({ error: resolveError }, { status: 409 });
					}
					const { resolution } = body as ResolveDoubleCountInput;
					track(
						goalId,
						accountId,
						resolution === "use_pay_down_goal"
							? "pay_down_goal"
							: "expense_category",
					);
				}
				return Response.json({});
			}
			const item = /^\/goals\/([^/]+)$/.exec(path);
			if (item && method === "PATCH") {
				goals = goals.map((goal) =>
					goal.id === item[1]
						? { ...goal, monthlyPlanned: body.monthlyPlanned }
						: goal,
				);
				return Response.json({});
			}
			throw new Error(`Unexpected request: ${method} ${url}`);
		}),
	);
	return { writes };
}

async function renderPayDown(
	options: Parameters<typeof stubPayDownApi>[0] & {
		readOnly?: boolean;
		hideAmounts?: boolean;
		width?: number;
		withLoanPlanner?: boolean;
	},
) {
	await page.viewport(options.width ?? 1280, 1000);
	const api = stubPayDownApi(options);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute();
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "goals",
				component: () => (
					<GoalsPage
						budgetId={BUDGET_ID}
						currency="USD"
						timezone="UTC"
						readOnly={options.readOnly ?? false}
						{...(options.withLoanPlanner && {
							extraSections: () => [
								{ id: "loan-planner", title: "Loans", content: null },
							],
							renderExtraCanvas: ({ id }) => <p>Loan Planner for {id}</p>,
						})}
					/>
				),
			}),
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/accounts/$accountId",
				component: () => <p>Register</p>,
			}),
		]),
		history: createMemoryHistory({ initialEntries: ["/goals"] }),
	});
	await render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={options.hideAmounts ?? false}>
				<RouterProvider router={router} />
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
	return { ...api, router };
}

const mortgageGoal = (overrides: Partial<GoalState> = {}): GoalState => ({
	id: "g-mortgage",
	name: "Mortgage Freedom",
	monthlyPlanned: 218_000,
	liabilities: [MORTGAGE],
	...overrides,
});

const rail = () =>
	page.getByRole("complementary", { name: "Goals Planner Rail" });
const canvas = () => page.getByRole("region", { name: "Goal Detail Canvas" });
const banner = () => page.getByRole("region", { name: "Double-Count Guard" });
const slider = () => canvas().getByRole("slider", { name: "Monthly Planned" });

async function expectRibbon(plannedGoals: string, leftToBudget: string) {
	await expect
		.element(page.getByTestId("ribbon-planned-goals"))
		.toHaveTextContent(`${plannedGoals}/mo`);
	await expect
		.element(page.getByTestId("ribbon-left-to-budget"))
		.toHaveTextContent(leftToBudget);
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("Pay Down Goals in the Planner Rail and canvas", () => {
	it("lists Pay Down Goals below Save Up Goals with payoff, plan and double-count flag", async () => {
		await renderPayDown({ goals: [mortgageGoal()] });
		await expect
			.element(rail())
			.toMatchTextContent(/Save Up Goals.*Pay Down Goals.*Mortgage Freedom/);
		const row = rail().getByRole("button", { name: /^Mortgage Freedom/ });
		await expect.element(row).toMatchTextContent(/Payoff [A-Z][a-z]{2} \d{4}/);
		await expect.element(row).toMatchTextContent(/\$2,180\.00\/mo/);
		await expect.element(row.getByLabelText("Double-counted")).toBeVisible();
	});

	it("shows the payoff, combined minimum and interest, and never plans below the minimum", async () => {
		const { writes } = await renderPayDown({
			goals: [mortgageGoal({ liabilities: [MORTGAGE, CARD] })].map((goal) => ({
				...goal,
				monthlyPlanned: 250_000,
			})),
			categoryPlanned: 0,
		});
		await expect
			.element(canvas())
			.toMatchTextContent(/Combined Minimum\$2,300/);
		await expect
			.element(canvas())
			.toMatchTextContent(/Est\. Total Interest\$[\d,]+\.\d{2}/);
		await expect
			.element(canvas().getByTestId("payoff-badge"))
			.toMatchTextContent(/^Payoff /);
		await expect.element(slider()).toHaveAttribute("min", "230000");

		await slider().fill("300000");
		await expectRibbon("$3,000.00", "$2,500.00");
		await vi.waitFor(() =>
			expect(writes).toContainEqual({
				method: "PATCH",
				path: "/goals/g-mortgage",
				body: { monthlyPlanned: 300_000 },
			}),
		);

		(slider().element() as HTMLInputElement).focus();
		await userEvent.keyboard("{Home}");
		await expectRibbon("$2,300.00", "$3,200.00");
	});

	it("explains a payment that never gets ahead of interest", async () => {
		await renderPayDown({
			goals: [
				mortgageGoal({
					liabilities: [{ ...MORTGAGE, minimumPayment: 100_000 }],
					monthlyPlanned: 100_000,
				}),
			],
			categoryPlanned: 0,
		});
		await expect
			.element(canvas().getByTestId("payoff-badge"))
			.toHaveTextContent("No payoff date");
		await expect
			.element(canvas())
			.toMatchTextContent(/never gets ahead of interest/);
		await expect.element(canvas()).toMatchTextContent(/Est\. Total Interest—/);
	});

	it("opens the liability's register until there is a Loan Planner", async () => {
		const { router } = await renderPayDown({ goals: [mortgageGoal()] });
		await canvas().getByRole("link", { name: "Open register" }).click();
		await vi.waitFor(() =>
			expect(router.state.location.pathname).toBe(
				"/budgets/fc/accounts/a-mortgage",
			),
		);
	});

	it("opens the liability in the Loan Planner once the page has one", async () => {
		await renderPayDown({ goals: [mortgageGoal()], withLoanPlanner: true });
		await canvas().getByRole("button", { name: "Open Loan Planner" }).click();
		await expect
			.element(page.getByText("Loan Planner for a-mortgage"))
			.toBeVisible();
	});

	it("creates a Pay Down Goal from the accounts and terms picked", async () => {
		const { writes } = await renderPayDown({ goals: [] });
		await rail().getByRole("button", { name: "New Pay Down Goal" }).click();
		const dialog = page.getByRole("dialog", { name: "New Pay Down Goal" });
		await dialog.getByLabelText("Goal name").fill("Card Freedom");
		await dialog.getByRole("checkbox", { name: "Sapphire" }).click();
		await dialog.getByLabelText("APR % for Sapphire").fill("21.99");
		await dialog.getByLabelText("Minimum payment for Sapphire").fill("120");
		await dialog.getByLabelText("Expense Category for Sapphire").click();
		await page.getByRole("option", { name: "Mortgage & Housing" }).click();
		const monthly = dialog.getByLabelText("Monthly Planned", { exact: true });
		await expect.element(monthly).toHaveValue("120.00");

		await monthly.fill("100");
		await dialog.getByRole("button", { name: "Create Pay Down Goal" }).click();
		await expect
			.element(dialog.getByRole("alert"))
			.toMatchTextContent(/at least the combined minimum of \$120\.00/);
		expect(writes).toEqual([]);

		await monthly.fill("150");
		await dialog.getByRole("button", { name: "Create Pay Down Goal" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(writes).toEqual([
			{
				method: "POST",
				path: "/goals",
				body: {
					kind: "pay_down",
					name: "Card Freedom",
					monthlyPlanned: 15_000,
					liabilities: [
						{
							accountId: "a-card",
							expenseCategoryId: "c-mortgage",
							aprBasisPoints: 2199,
							minimumPayment: 12_000,
							monthlyEscrowFees: 0,
						},
					],
				},
			},
		]);
		await expect
			.element(canvas().getByText("Card Freedom", { exact: true }))
			.toBeVisible();
	});

	it("shows a credit card's saved terms read-only, without escrow", async () => {
		await renderPayDown({
			goals: [],
			cardTerms: {
				aprBasisPoints: 1999,
				minimumPayment: 12_000,
				monthlyEscrowFees: 0,
			},
		});
		await rail().getByRole("button", { name: "New Pay Down Goal" }).click();
		const dialog = page.getByRole("dialog", { name: "New Pay Down Goal" });
		await dialog.getByRole("checkbox", { name: "Sapphire" }).click();

		const saved = dialog.getByText(/From its credit card/);
		await expect
			.element(saved)
			.toMatchTextContent(/19\.99% APR, \$120\.00\/mo minimum\./);
		await expect.element(saved).not.toMatchTextContent("escrow");
		await expect
			.element(dialog.getByLabelText("APR % for Sapphire"))
			.not.toBeInTheDocument();
	});

	it("shows a Loan Account's own terms read-only, and leaves them out of the link", async () => {
		const { writes } = await renderPayDown({
			goals: [],
			loanTerms: {
				aprBasisPoints: 600,
				minimumPayment: 40_000,
				monthlyEscrowFees: 5_000,
			},
		});
		await rail().getByRole("button", { name: "New Pay Down Goal" }).click();
		const dialog = page.getByRole("dialog", { name: "New Pay Down Goal" });
		await dialog.getByLabelText("Goal name").fill("House");
		await dialog.getByRole("checkbox", { name: "Home Mortgage" }).click();

		await expect
			.element(dialog.getByText(/From its Loan Account/))
			.toMatchTextContent(
				/6\.00% APR, \$400\.00\/mo minimum, including \$50\.00 escrow and fees/,
			);
		await expect
			.element(dialog.getByLabelText("APR % for Home Mortgage"))
			.not.toBeInTheDocument();
		await dialog.getByRole("button", { name: "Create Pay Down Goal" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(writes[0].body).toMatchObject({
			monthlyPlanned: 40_000,
			liabilities: [{ accountId: "a-mortgage", expenseCategoryId: null }],
		});
	});

	it("drills from the list into the canvas and back on a phone", async () => {
		await renderPayDown({ goals: [mortgageGoal()], width: 390 });
		await expect.element(banner()).toBeVisible();
		await expect.element(canvas()).not.toBeInTheDocument();
		await rail()
			.getByRole("button", { name: /^Mortgage Freedom/ })
			.click();
		await expect.element(slider()).toBeVisible();
		await expect.element(rail()).not.toBeInTheDocument();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
		await page.getByRole("button", { name: "Back to Goals list" }).click();
		await expect.element(rail()).toBeVisible();
	});
});

describe("Double-Count Guard and 3-way tracking", () => {
	it("Use Pay Down Goal zeroes the Category and clears the banner", async () => {
		const { writes } = await renderPayDown({ goals: [mortgageGoal()] });
		await expect
			.element(banner())
			.toMatchTextContent(
				/Home Mortgage is counted twice.*Mortgage & Housing \(\$2,180\.00 Planned\)/,
			);
		await expectRibbon("$2,180.00", "$1,140.00");
		await banner()
			.getByRole("button", { name: "Use Pay Down Goal (zero Category)" })
			.click();
		await expect.element(banner()).not.toBeInTheDocument();
		await expectRibbon("$2,180.00", "$3,320.00");
		expect(writes).toEqual([
			{
				method: "POST",
				path: "/goals/g-mortgage/liabilities/a-mortgage/resolve",
				body: { resolution: "use_pay_down_goal" },
			},
		]);
	});

	it("Keep Expense Category takes the payment out of Planned Goals", async () => {
		await renderPayDown({ goals: [mortgageGoal()] });
		await banner()
			.getByRole("button", { name: "Keep Expense Category" })
			.click();
		await expect.element(banner()).not.toBeInTheDocument();
		await expectRibbon("$0.00", "$3,320.00");
		await expect
			.element(canvas().getByRole("button", { name: "Expense Category" }))
			.toHaveAttribute("aria-pressed", "true");
		await expect
			.element(canvas())
			.toMatchTextContent(/planned in Mortgage & Housing, not in this Goal/);
		await expect.element(slider()).toBeDisabled();
	});

	it("shows how things stand when someone else resolved it first", async () => {
		await renderPayDown({
			goals: [mortgageGoal()],
			resolveError: "This liability is no longer counted twice",
		});
		await banner()
			.getByRole("button", { name: "Keep Expense Category" })
			.click();
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("This liability is no longer counted twice");
		await expect.element(banner()).not.toBeInTheDocument();
	});

	it("switches a liability between all three paths inline", async () => {
		const { writes } = await renderPayDown({ goals: [mortgageGoal()] });
		const paths = canvas().getByRole("group", {
			name: "Track Home Mortgage payments in",
		});
		for (const name of ["Unplanned", "Expense Category", "Pay Down Goal"]) {
			await paths.getByRole("button", { name }).click();
			await expect
				.element(paths.getByRole("button", { name }))
				.toHaveAttribute("aria-pressed", "true");
			await expect.element(banner()).not.toBeInTheDocument();
		}
		await expectRibbon("$2,180.00", "$3,320.00");
		expect(writes.map(({ body }) => body)).toEqual([
			{ trackingPath: "unplanned" },
			{ trackingPath: "expense_category" },
			{ trackingPath: "pay_down_goal" },
		]);
	});

	it("is read-only for a Viewer", async () => {
		await renderPayDown({ goals: [mortgageGoal()], readOnly: true });
		for (const button of [
			banner().getByRole("button", { name: /^Use Pay Down Goal/ }),
			banner().getByRole("button", { name: "Keep Expense Category" }),
			canvas().getByRole("button", { name: "Unplanned" }),
			canvas().getByRole("button", { name: "Edit" }),
			canvas().getByRole("button", { name: /^Delete/ }),
			rail().getByRole("button", { name: "New Pay Down Goal" }),
		]) {
			await expect.element(button).toBeDisabled();
		}
		await expect.element(slider()).toBeDisabled();
	});

	it("masks every amount and locks amount changes with Hide Amounts", async () => {
		await renderPayDown({ goals: [mortgageGoal()], hideAmounts: true });
		await expect
			.element(banner())
			.toMatchTextContent(new RegExp(`\\(${AMOUNT_MASK} Planned\\)`));
		await expect
			.element(slider())
			.toHaveAttribute("aria-valuetext", AMOUNT_MASK);
		expect(document.body.textContent ?? "").not.toMatch(/\$\d/);
		await expect.element(slider()).toBeDisabled();
		await expect
			.element(banner().getByRole("button", { name: /^Use Pay Down Goal/ }))
			.toBeDisabled();
	});
});
