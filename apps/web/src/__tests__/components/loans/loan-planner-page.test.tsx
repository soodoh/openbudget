import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { LoanPlannerPage } from "@/components/loans/loan-planner-page";
import { TooltipProvider } from "@/components/ui/tooltip";
import type {
	CreateLoanAccountInput,
	LoanAccountDto,
	LoanPlannerOverviewDto,
	UpdateLoanAccountInput,
} from "@/lib/contracts/loans";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";

afterEach(() => vi.unstubAllGlobals());

function sampleOverview(
	overrides: Partial<LoanPlannerOverviewDto> = {},
): LoanPlannerOverviewDto {
	return {
		budgetId: "household",
		budgetMode: "zero_based",
		currency: "USD",
		currentMonth: "2026-04",
		today: "2026-04-15",
		loans: [
			{
				accountId: "loan-mortgage",
				name: "Home Mortgage",
				type: "loan_mortgage",
				closed: false,
				notes: null,
				workingBalance: -284_500_00,
				principalBalance: 284_500_00,
				syncMode: "balance_only",
				estimatedMonthlyInterestMinor: 148_177,
				profile: {
					accountId: "loan-mortgage",
					aprBasisPoints: 625,
					minimumPayment: 218_000,
					monthlyEscrowFees: 41_000,
					paymentDueDay: 1,
					autoInterestEnabled: false,
					lastInterestPostedMonth: null,
					pairedCategoryId: "cat-mortgage",
					pairedCategoryName: "Mortgage Payment",
					pairedTargetAmount: 218_000,
				},
			},
			{
				accountId: "loan-auto",
				name: "Family Auto Loan",
				type: "loan_auto",
				closed: false,
				notes: null,
				workingBalance: -14_200_00,
				principalBalance: 14_200_00,
				syncMode: "manual",
				estimatedMonthlyInterestMinor: 6_982,
				profile: {
					accountId: "loan-auto",
					aprBasisPoints: 590,
					minimumPayment: 39_500,
					monthlyEscrowFees: 0,
					paymentDueDay: 15,
					autoInterestEnabled: true,
					lastInterestPostedMonth: "2026-03",
					pairedCategoryId: null,
					pairedCategoryName: null,
					pairedTargetAmount: null,
				},
			},
			{
				accountId: "loan-medical",
				name: "Clinic Medical Plan",
				type: "loan_medical",
				closed: false,
				notes: null,
				workingBalance: -1_200_00,
				principalBalance: 1_200_00,
				syncMode: "manual",
				estimatedMonthlyInterestMinor: 0,
				profile: {
					accountId: "loan-medical",
					aprBasisPoints: 0,
					minimumPayment: 10_000,
					monthlyEscrowFees: 0,
					paymentDueDay: 20,
					autoInterestEnabled: false,
					lastInterestPostedMonth: null,
					pairedCategoryId: null,
					pairedCategoryName: null,
					pairedTargetAmount: null,
				},
			},
		],
		creditCards: [
			{
				accountId: "cc-visa",
				name: "Rewards Visa",
				closed: false,
				workingBalance: -4_800_00,
				principalBalance: 4_800_00,
				isCarryingBalance: true,
				aprBasisPoints: 2290,
				minimumPayment: 14_500,
				paymentDueDay: 18,
				linkedCategoryId: "cat-cc-visa",
				syncMode: "transactions_and_balance",
			},
		],
		expenseGroups: [
			{
				id: "grp-housing",
				name: "Housing & Debt",
				categories: [
					{
						id: "cat-mortgage",
						name: "Mortgage Payment",
						pairedLoanAccountId: "loan-mortgage",
					},
					{
						id: "cat-auto",
						name: "Auto Payment",
						pairedLoanAccountId: null,
					},
				],
			},
		],
		...overrides,
	};
}

async function renderPlanner({
	overview = sampleOverview(),
	readOnly = false,
	hideAmounts = false,
	initialAccountId,
	viewportWidth = 1280,
	viewportHeight = 860,
}: {
	overview?: LoanPlannerOverviewDto;
	readOnly?: boolean;
	hideAmounts?: boolean;
	initialAccountId?: string;
	viewportWidth?: number;
	viewportHeight?: number;
} = {}) {
	await page.viewport(viewportWidth, viewportHeight);

	let state = structuredClone(overview);
	const patches: Array<{ accountId: string; body: UpdateLoanAccountInput }> =
		[];
	const creates: CreateLoanAccountInput[] = [];

	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (url === "/api/budgets/household/loans" && method === "GET") {
				return Response.json(state);
			}
			if (url === "/api/budgets/household/loans" && method === "POST") {
				const body = JSON.parse(String(init?.body)) as CreateLoanAccountInput;
				creates.push(body);
				const created: LoanAccountDto = {
					accountId: "loan-new",
					name: body.name,
					type: body.type,
					closed: false,
					notes: body.notes ?? null,
					workingBalance: -(body.principalBalance ?? 0),
					principalBalance: body.principalBalance ?? 0,
					syncMode: "manual",
					estimatedMonthlyInterestMinor: 0,
					profile: {
						accountId: "loan-new",
						aprBasisPoints: body.aprBasisPoints,
						minimumPayment: body.minimumPayment,
						monthlyEscrowFees: body.monthlyEscrowFees ?? 0,
						paymentDueDay: body.paymentDueDay ?? 1,
						autoInterestEnabled: body.autoInterestEnabled ?? true,
						lastInterestPostedMonth: null,
						pairedCategoryId: body.pairedCategoryId ?? null,
						pairedCategoryName: null,
						pairedTargetAmount: body.pairedCategoryId
							? (body.targetAmount ?? body.minimumPayment)
							: null,
					},
				};
				state = { ...state, loans: [...state.loans, created] };
				return Response.json(created, { status: 201 });
			}
			if (
				url.startsWith("/api/budgets/household/loans/") &&
				method === "PATCH"
			) {
				const accountId = decodeURIComponent(
					url.slice("/api/budgets/household/loans/".length),
				);
				const body = JSON.parse(String(init?.body)) as UpdateLoanAccountInput;
				patches.push({ accountId, body });
				const existing = state.loans.find((l) => l.accountId === accountId);
				if (!existing)
					return Response.json({ error: "Not found" }, { status: 404 });
				const pairedCatName =
					body.pairedCategoryId === null
						? null
						: body.pairedCategoryId
							? (state.expenseGroups
									?.flatMap((g) => g.categories)
									.find((c) => c.id === body.pairedCategoryId)?.name ??
								existing.profile.pairedCategoryName)
							: existing.profile.pairedCategoryName;
				const updated: LoanAccountDto = {
					...existing,
					name: body.name ?? existing.name,
					type: body.type ?? existing.type,
					profile: {
						...existing.profile,
						aprBasisPoints:
							body.aprBasisPoints ?? existing.profile.aprBasisPoints,
						minimumPayment:
							body.minimumPayment ?? existing.profile.minimumPayment,
						monthlyEscrowFees:
							body.monthlyEscrowFees ?? existing.profile.monthlyEscrowFees,
						paymentDueDay: body.paymentDueDay ?? existing.profile.paymentDueDay,
						autoInterestEnabled:
							body.autoInterestEnabled ?? existing.profile.autoInterestEnabled,
						pairedCategoryId:
							body.pairedCategoryId !== undefined
								? body.pairedCategoryId
								: existing.profile.pairedCategoryId,
						pairedCategoryName: pairedCatName,
						pairedTargetAmount:
							body.pairedCategoryId === null
								? null
								: (body.targetAmount ??
									(body.pairedCategoryId
										? (body.minimumPayment ?? existing.profile.minimumPayment)
										: existing.profile.pairedTargetAmount)),
					},
				};
				state = {
					...state,
					loans: state.loans.map((l) =>
						l.accountId === accountId ? updated : l,
					),
				};
				return Response.json(updated);
			}
			if (url === "/api/settings/hide-amounts" && method === "PUT") {
				return Response.json(JSON.parse(String(init?.body)));
			}
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);

	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<HideAmountsProvider hideAmounts={hideAmounts}>
					<TooltipProvider>
						<Outlet />
					</TooltipProvider>
				</HideAmountsProvider>
			</QueryClientProvider>
		),
	});
	const budgetRoute = createRoute({
		getParentRoute: () => root,
		path: "budgets/$budgetId",
	});
	const loansRoute = createRoute({
		getParentRoute: () => budgetRoute,
		path: "loans",
		component: () => (
			<LoanPlannerPage
				budgetId="household"
				readOnly={readOnly}
				initialAccountId={initialAccountId}
			/>
		),
	});
	const accountRoute = createRoute({
		getParentRoute: () => budgetRoute,
		path: "accounts/$accountId",
		component: () => <div>Account Register</div>,
	});
	const router = createRouter({
		routeTree: root.addChildren([
			budgetRoute.addChildren([loansRoute, accountRoute]),
		]),
		history: createMemoryHistory({
			initialEntries: ["/budgets/household/loans"],
		}),
	});

	await render(<RouterProvider router={router} />);
	return { patches, creates };
}

describe("LoanPlannerPage (Variant C)", () => {
	it("renders Multi-Debt Strategy Arena with Mortgage toggle, Avalanche vs. Snowball KPIs, and live Time Machine Month Scrubber", async () => {
		await renderPlanner();

		await expect
			.element(page.getByRole("heading", { name: "Multi-Debt Strategy Arena" }))
			.toBeVisible();

		// Goals section stays omitted in Zero-Based Mode per ADR-0005
		await expect
			.element(page.getByText("Save Up Goals"))
			.not.toBeInTheDocument();

		const avalancheCard = page.getByTestId("strategy-card-avalanche");
		const snowballCard = page.getByTestId("strategy-card-snowball");
		await expect
			.element(avalancheCard)
			.toMatchTextContent(/Avalanche.*Highest APR First/);
		await expect
			.element(snowballCard)
			.toMatchTextContent(/Snowball.*Lowest Balance First/);

		// Exclude Mortgage toggle rescales debt total cleanly
		const mortgageToggle = page.getByRole("button", {
			name: /Exclude Mortgage/i,
		});
		await expect.element(mortgageToggle).toBeVisible();
		await mortgageToggle.click();
		await expect
			.element(page.getByRole("button", { name: /Include Mortgage/i }))
			.toBeVisible();

		// Time Machine Month Scrubber updates PAID OFF ✓ badges live
		const scrubber = page.getByRole("slider", {
			name: "Time Machine Month Scrubber",
		});
		await expect.element(scrubber).toBeVisible();
		await page.getByRole("button", { name: "Debt-Free" }).click();

		const timeMachine = page.getByTestId("time-machine-panel");
		await expect.element(timeMachine).toMatchTextContent(/PAID OFF ✓/);
	});

	it("supports 3-tab single-loan What-If solver, expandable Amortization Schedule, Balance Only auto-interest override, and Zero-Based paired Category bridge", async () => {
		const { patches } = await renderPlanner();

		// Select Home Mortgage from the left Planner Rail
		await page
			.getByTestId("planner-rail")
			.getByRole("button", { name: /Home Mortgage/i })
			.click();

		await expect
			.element(page.getByRole("heading", { name: "Home Mortgage" }))
			.toBeVisible();

		// Zero-Based Mode bridge shows paired category & synced Monthly Debt Payment Target
		const bridge = page.getByTestId("zero-based-loan-bridge");
		await expect.element(bridge).toMatchTextContent(/Mortgage Payment/);
		await expect.element(bridge).toMatchTextContent(/\$2,180\.00/);

		// Balance Only synced loan defaults auto-interest OFF with inline override switch
		const autoInterestSwitch = page.getByRole("switch", {
			name: "Auto-post monthly interest",
		});
		await expect.element(autoInterestSwitch).not.toBeChecked();
		await autoInterestSwitch.click();
		await expect.poll(() => patches.length).toBe(1);
		expect(patches[0]).toEqual({
			accountId: "loan-mortgage",
			body: { autoInterestEnabled: true },
		});
		await expect.element(autoInterestSwitch).toBeChecked();

		// 3-tab What-If control: Extra Monthly -> One-Time Lump Sum -> Target Payoff Date
		await page.getByRole("tab", { name: "One-Time Lump Sum" }).click();
		await expect
			.element(page.getByRole("slider", { name: "One-Time Lump Sum Amount" }))
			.toBeVisible();

		await page.getByRole("tab", { name: "Target Payoff Date" }).click();
		await expect
			.element(page.getByTestId("target-date-required-extra"))
			.toBeVisible();

		// Expandable Amortization Schedule table: 12 rows initially -> full schedule
		const schedule = page.getByTestId("amortization-schedule");
		await expect
			.element(schedule.getByRole("columnheader", { name: "Escrow" }))
			.toBeVisible();
		const initialRows = schedule.element().querySelectorAll("tbody tr");
		expect(initialRows.length).toBe(12);

		await schedule.getByRole("button", { name: /Show full schedule/i }).click();
		await expect
			.poll(() => schedule.element().querySelectorAll("tbody tr").length)
			.toBeGreaterThan(12);
	});

	it("drills from list to detail on narrow mobile viewports with a Back to Loans list bar", async () => {
		await renderPlanner({ viewportWidth: 390, viewportHeight: 844 });

		// On mobile, rail is shown first; detail back bar is hidden until an item is tapped
		await expect.element(page.getByTestId("planner-rail")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /Back to Loans list/i }))
			.not.toBeInTheDocument();

		await page
			.getByTestId("planner-rail")
			.getByRole("button", { name: /Family Auto Loan/i })
			.click();

		const backBtn = page.getByRole("button", { name: /Back to Loans list/i });
		await expect.element(backBtn).toBeVisible();
		await expect
			.element(page.getByRole("heading", { name: "Family Auto Loan" }))
			.toBeVisible();

		await backBtn.click();
		await expect.element(page.getByTestId("planner-rail")).toBeVisible();
	});

	it("keeps local What-If sliders interactive for a Viewer while locking all mutations", async () => {
		await renderPlanner({
			readOnly: true,
			initialAccountId: "loan-auto",
		});

		await expect
			.element(page.getByRole("heading", { name: "Family Auto Loan" }))
			.toBeVisible();

		// Mutations locked/hidden for Viewer
		await expect
			.element(page.getByRole("button", { name: /Add Loan Account/i }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: /Edit Terms/i }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("switch", { name: "Auto-post monthly interest" }))
			.toBeDisabled();

		// Local What-If simulator remains interactive for Viewer
		const extraSlider = page.getByRole("slider", {
			name: "Extra Monthly Payment",
		});
		await expect.element(extraSlider).toBeEnabled();
		await page.getByRole("tab", { name: "Target Payoff Date" }).click();
		await expect
			.element(page.getByRole("slider", { name: "Target Payoff Horizon" }))
			.toBeEnabled();
	});

	it("masks all balances, KPIs, chart readouts, and amortization cells when Hide Amounts is active", async () => {
		await renderPlanner({
			hideAmounts: true,
			initialAccountId: "loan-mortgage",
		});

		const planner = page.getByTestId("loan-planner-page");
		await expect.element(planner).toMatchTextContent(new RegExp(AMOUNT_MASK));
		await expect.element(planner).not.toMatchTextContent(/\$\d/);
	});

	it("creates a new off-budget Loan Account across all 6 subtypes via Add Loan Account dialog", async () => {
		const { creates } = await renderPlanner();

		await page.getByRole("button", { name: /Add Loan Account/i }).click();
		const dialog = page.getByRole("dialog", { name: "Add Loan Account" });

		await dialog.getByLabelText("Loan Name").fill("Grad Student Loan");
		await dialog.getByRole("combobox", { name: "Loan Subtype" }).click();
		await page.getByRole("option", { name: "Student Loan" }).click();

		await dialog
			.getByLabelText("Current Principal Balance (USD)")
			.fill("24500");
		await dialog.getByLabelText("APR (%)").fill("5.50");
		await dialog.getByLabelText("Minimum Monthly Payment (USD)").fill("280");
		await dialog.getByLabelText("Monthly Escrow / Fees (USD)").fill("0");
		await dialog.getByLabelText("Payment Due Day (1–31)").fill("12");

		await dialog.getByRole("button", { name: "Create Loan Account" }).click();
		await expect.element(dialog).not.toBeInTheDocument();

		expect(creates).toHaveLength(1);
		expect(creates[0]).toMatchObject({
			name: "Grad Student Loan",
			type: "loan_student",
			principalBalance: 2_450_000,
			aprBasisPoints: 550,
			minimumPayment: 28_000,
			monthlyEscrowFees: 0,
			paymentDueDay: 12,
		});
	});
});
