import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ForecastGoalsPage } from "@/components/goals/forecast-goals-page";
import type {
	GoalLiabilityDto,
	GoalListResponse,
	PayDownGoalDto,
} from "@/lib/contracts/goals";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";
import { computePayDownProjection } from "@/lib/planning/pay-down-projection";
import { makeAccount } from "../../account-fixture";
import {
	ACCOUNTS_URL,
	BUDGET_ID,
	carLoan,
	makeLoan,
} from "../loans/loan-planner-harness";

const API = `/api/budgets/${BUDGET_ID}`;

const FAMILY_LOAN = makeAccount({
	id: "family",
	budgetId: BUDGET_ID,
	name: "Family Loan",
	type: "other_liability",
	onBudget: false,
	workingBalance: -500_000,
});

function liability(account: AccountSummary): GoalLiabilityDto {
	return {
		accountId: account.id,
		accountName: account.name,
		accountType: account.type,
		debtBalance: Math.max(0, -account.workingBalance),
		trackingPath: "pay_down_goal",
		expenseCategoryId: null,
		expenseCategoryName: null,
		aprBasisPoints: 600,
		minimumPayment: 40_000,
		monthlyEscrowFees: 0,
		hasLoanProfile: account.loanTerms !== null,
		ineligibleReason: null,
	};
}

function payDownGoal(accounts: AccountSummary[]): PayDownGoalDto {
	const liabilities = accounts.map(liability);
	const monthlyPlanned = 40_000 * liabilities.length;
	return {
		id: "g-debt",
		budgetId: BUDGET_ID,
		name: "Debt Free",
		kind: "pay_down",
		monthlyPlanned,
		liabilities,
		sortOrder: 0,
		isCompleted: false,
		isArchived: false,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		hasDoubleCountConflict: false,
		projection: computePayDownProjection({
			debts: liabilities,
			monthlyPlanned,
			currentMonth: "2026-01",
		}),
	};
}

async function renderGoals({
	accounts = [carLoan(), FAMILY_LOAN],
	linked = [],
	readOnly = false,
	hideAmounts = false,
	width = 1280,
	accountsResponse,
}: {
	accounts?: AccountSummary[];
	/** Liabilities of the one Pay Down Goal; with none, there is no Goal. */
	linked?: AccountSummary[];
	readOnly?: boolean;
	hideAmounts?: boolean;
	width?: number;
	accountsResponse?: () => Promise<Response>;
} = {}) {
	await page.viewport(width, 800);
	let current = accounts;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === ACCOUNTS_URL) {
				return accountsResponse?.() ?? Response.json(current);
			}
			if (url === `${API}/bank-sync`) {
				return Response.json({ connections: [], links: [] });
			}
			if (url === `${API}/goals`) {
				return Response.json({
					goals: linked.length > 0 ? [payDownGoal(linked)] : [],
					totalPlannedGoals: 40_000 * linked.length,
					accountAllocations: [],
					liabilityAccounts: [],
					doubleCountConflicts: [],
				} satisfies GoalListResponse);
			}
			if (url.startsWith(`${API}/forecast/month`)) {
				return Response.json({
					totals: {
						expectedIncome: 1_000_000,
						plannedExpenses: 0,
						plannedGoals: 40_000 * linked.length,
						leftToBudget: 1_000_000 - 40_000 * linked.length,
					},
				});
			}
			throw new Error(`Unexpected request: ${url}`);
		}),
	);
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
					<ForecastGoalsPage
						budgetId={BUDGET_ID}
						currency="USD"
						timezone="UTC"
						readOnly={readOnly}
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
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<RouterProvider router={router} />
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
	return {
		router,
		client,
		/** The next accounts read answers with these. */
		async changeAccounts(next: AccountSummary[]) {
			current = next;
			await client.invalidateQueries({
				queryKey: queryKeys.accounts(BUDGET_ID),
			});
		},
	};
}

const rail = () =>
	page.getByRole("complementary", { name: "Goals Planner Rail" });
const canvas = () => page.getByRole("region", { name: "Goal Detail Canvas" });
const debt = (name: string) =>
	rail().getByRole("button", { name: new RegExp(`^${name}`) });
const goalRow = () => rail().getByRole("button", { name: /^Debt Free/ });
const linkedLiability = (name: string) =>
	canvas().getByRole("listitem", { name });
const openPlanner = (name: string) =>
	linkedLiability(name).getByRole("button", { name: "Open Loan Planner" });

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-01-10T12:00:00Z"));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("Loan Planner in the Forecast Goals rail", () => {
	it("worked example: opens the linked loan in the rail and the other liability in its register", async () => {
		const { router } = await renderGoals({
			linked: [carLoan(), FAMILY_LOAN],
		});

		await openPlanner("Car Loan").click();

		await expect
			.element(debt("Car Loan"))
			.toHaveAttribute("aria-current", "true");
		await expect
			.element(canvas().getByTestId("loan-payoff-date"))
			.toHaveTextContent("Oct 2028");
		await expect
			.element(canvas().getByTestId("loan-monthly-payment"))
			.toHaveTextContent("$400.00");

		await goalRow().click();
		await expect.element(openPlanner("Family Loan")).not.toBeInTheDocument();
		await linkedLiability("Family Loan")
			.getByRole("link", { name: "Open register" })
			.click();
		await vi.waitFor(() =>
			expect(router.state.location.pathname).toBe(
				`/budgets/${BUDGET_ID}/accounts/family`,
			),
		);
	});

	it("keeps the register for a closed loan and a card with no carrying balance", async () => {
		const closed = carLoan({ id: "old", name: "Old Loan", closed: true });
		const card = makeAccount({
			id: "card",
			budgetId: BUDGET_ID,
			name: "Sapphire",
			type: "credit_card",
		});
		await renderGoals({
			accounts: [carLoan(), closed, card],
			linked: [carLoan(), closed, card],
		});

		await expect.element(openPlanner("Car Loan")).toBeVisible();
		for (const name of ["Old Loan", "Sapphire"]) {
			await expect
				.element(
					linkedLiability(name).getByRole("link", { name: "Open register" }),
				)
				.toBeVisible();
		}
	});

	it("lets a user with no Goals select a debt or the Arena", async () => {
		await renderGoals();

		await debt("Car Loan").click();
		await expect
			.element(canvas().getByRole("heading", { name: "Car Loan" }))
			.toBeVisible();

		await debt("Strategy Arena").click();
		await expect
			.element(canvas().getByRole("heading", { name: "Strategy Arena" }))
			.toBeVisible();
		await expect
			.element(canvas().getByRole("heading", { name: "Car Loan" }))
			.not.toBeInTheDocument();
	});

	it("opens the Arena when there are no debts", async () => {
		await renderGoals({ accounts: [] });

		await debt("Strategy Arena").click();

		await expect
			.element(canvas())
			.toMatchTextContent("No debts to compare yet");
	});

	it("drills into a debt on a narrow screen and back to the rail", async () => {
		await renderGoals({
			accounts: [
				...Array.from({ length: 30 }, (_, i) =>
					makeLoan({ id: `loan-${i}`, name: `Loan ${i}` }),
				),
				carLoan(),
			],
			linked: [carLoan()],
			width: 390,
		});
		await expect.element(canvas()).not.toBeInTheDocument();
		// The Loans section is at the foot of the rail, below the fold.
		await expect.element(debt("Car Loan")).toBeVisible();
		debt("Car Loan").element().scrollIntoView();
		expect(window.scrollY).toBeGreaterThan(400);

		await debt("Car Loan").click();

		const back = page.getByRole("button", { name: "Back to Goals list" });
		await expect.element(back).toBeInViewport();
		await expect
			.element(canvas().getByRole("heading", { name: "Car Loan" }))
			.toBeVisible();
		await expect.element(rail()).not.toBeInTheDocument();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);

		await back.click();
		await expect.element(rail()).toBeVisible();
		await expect.element(canvas()).not.toBeInTheDocument();
	});

	it("swaps the canvas between a Goal and a debt", async () => {
		await renderGoals({ linked: [carLoan()] });
		const slider = canvas().getByRole("slider", { name: "Monthly Planned" });
		await expect.element(slider).toBeVisible();

		await debt("Car Loan").click();
		await expect
			.element(canvas().getByTestId("loan-payoff-date"))
			.toBeVisible();
		await expect.element(slider).not.toBeInTheDocument();
		await expect.element(goalRow()).not.toHaveAttribute("aria-current");

		await goalRow().click();
		await expect.element(slider).toBeVisible();
		await expect
			.element(canvas().getByTestId("loan-payoff-date"))
			.not.toBeInTheDocument();
		await expect.element(debt("Car Loan")).not.toHaveAttribute("aria-current");
	});

	it.each([
		["closed", [carLoan({ closed: true })]],
		["removed", []],
	])("falls back to the Goal when the selected loan is %s", async (_, next) => {
		const { changeAccounts } = await renderGoals({ linked: [carLoan()] });
		await debt("Car Loan").click();
		await expect
			.element(canvas().getByTestId("loan-payoff-date"))
			.toBeVisible();

		await changeAccounts(next);

		await expect.element(goalRow()).toHaveAttribute("aria-current", "true");
		await expect
			.element(canvas().getByRole("slider", { name: "Monthly Planned" }))
			.toBeVisible();
		// Reopening the loan doesn't bring its view back unasked.
		await changeAccounts([carLoan()]);
		await expect.element(debt("Car Loan")).toBeVisible();
		await expect.element(goalRow()).toHaveAttribute("aria-current", "true");
	});

	it("returns to the rail on a narrow screen when the open loan is closed", async () => {
		const { changeAccounts } = await renderGoals({
			accounts: [makeLoan(), carLoan()],
			width: 390,
		});
		await debt("Car Loan").click();
		await expect.element(canvas()).toBeVisible();

		await changeAccounts([makeLoan(), carLoan({ closed: true })]);

		await expect.element(rail()).toBeVisible();
		await expect.element(canvas()).not.toBeInTheDocument();
	});

	it("waits for a fresh accounts read before listing debts or linking to them", async () => {
		const read = Promise.withResolvers<Response>();
		await renderGoals({
			linked: [carLoan()],
			accountsResponse: () => read.promise,
		});

		await expect
			.element(rail().getByRole("status", { name: "Loading loans" }))
			.toBeVisible();
		await expect.element(linkedLiability("Car Loan")).toBeVisible();
		await expect
			.element(linkedLiability("Car Loan").getByRole("link"))
			.not.toBeInTheDocument();
		await expect.element(openPlanner("Car Loan")).not.toBeInTheDocument();

		read.resolve(Response.json([carLoan()]));
		await expect.element(openPlanner("Car Loan")).toBeVisible();
		await expect.element(debt("Car Loan")).toBeVisible();
	});

	it("says why the loans couldn't load and keeps the register", async () => {
		await renderGoals({
			linked: [carLoan()],
			accountsResponse: async () =>
				Response.json({ error: "Accounts are unavailable" }, { status: 500 }),
		});

		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Accounts are unavailable");
		await expect
			.element(
				linkedLiability("Car Loan").getByRole("link", {
					name: "Open register",
				}),
			)
			.toBeVisible();
		await expect
			.element(rail())
			.not.toMatchTextContent("No open Loan Accounts");
	});

	it("locks loan changes for a Viewer", async () => {
		await renderGoals({ readOnly: true });

		await debt("Car Loan").click();

		await expect
			.element(canvas().getByRole("switch", { name: /Post interest/ }))
			.toBeDisabled();
	});

	it("masks the rail and the loan with Hide Amounts", async () => {
		await renderGoals({ hideAmounts: true });

		await debt("Car Loan").click();

		await expect.element(debt("Car Loan")).toMatchTextContent(AMOUNT_MASK);
		await expect
			.element(canvas().getByTestId("loan-monthly-payment"))
			.toHaveTextContent(AMOUNT_MASK);
		expect(document.body.textContent ?? "").not.toMatch(/\$\d/);
	});
});
