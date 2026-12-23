import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { LoanPlannerPage } from "@/components/loans/loan-planner-page";
import type { BankAccountLinkDto } from "@/lib/contracts/bank-sync";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { HideAmountsProvider } from "@/lib/hide-amounts";
import { makeAccount } from "../../account-fixture";
import { pairingResponses } from "../../loan-pairing-fixture";

const BUDGET_ID = "budget-1";
const ACCOUNTS_URL = `/api/budgets/${BUDGET_ID}/accounts`;

const TERMS = {
	aprBasisPoints: 625,
	minimumPayment: 218_000,
	monthlyEscrowFees: 42_000,
	paymentDueDay: 1,
};

function makeLoan(overrides: Partial<AccountSummary> = {}): AccountSummary {
	return makeAccount({
		id: "mortgage",
		budgetId: BUDGET_ID,
		name: "Home Mortgage",
		type: "loan_mortgage",
		onBudget: false,
		workingBalance: -28_450_000,
		loanTerms: TERMS,
		autoInterestEnabled: true,
		...overrides,
	}) as AccountSummary;
}

const carLoan = (overrides: Partial<AccountSummary> = {}) =>
	makeLoan({
		id: "car",
		name: "Car Loan",
		type: "loan_auto",
		workingBalance: -1_200_000,
		loanTerms: {
			aprBasisPoints: 600,
			minimumPayment: 40_000,
			monthlyEscrowFees: 0,
			paymentDueDay: 15,
		},
		...overrides,
	});

async function renderPlanner({
	accounts = [makeLoan()],
	links = [],
	readOnly = false,
	hideAmounts = false,
	width = 1280,
	setAside,
	owedThisMonth,
	pairing,
	client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	}),
}: {
	accounts?: AccountSummary[];
	links?: Partial<BankAccountLinkDto>[];
	readOnly?: boolean;
	hideAmounts?: boolean;
	width?: number;
	/** **Available** in each card's Credit Card Payment Category, by account ID. */
	setAside?: Record<string, number>;
	/**
	 * What the budget grid says each card owes through this month, by account
	 * ID. Defaults to its working balance, which counts later months too.
	 */
	owedThisMonth?: Record<string, number>;
	/** What the pairing footer reads; without it the Budget's mode is unknown. */
	pairing?: Parameters<typeof pairingResponses>[1];
	client?: QueryClient;
} = {}) {
	await page.viewport(width, 900);
	let current = accounts;
	const patches: { url: string; body: unknown }[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (url === ACCOUNTS_URL && method === "GET") {
				return Response.json(current);
			}
			const paired = pairing && pairingResponses(BUDGET_ID, pairing);
			const pairingResponse = paired?.[url.split("?")[0]];
			if (pairingResponse && method === "GET") {
				return Response.json(pairingResponse);
			}
			if (url === `/api/budgets/${BUDGET_ID}/grid?month=2026-01` && setAside) {
				const categories = Object.entries(setAside).map(
					([linkedAccountId, available]) => {
						const card = current.find(({ id }) => id === linkedAccountId);
						const debt =
							owedThisMonth?.[linkedAccountId] ??
							Math.max(0, -(card?.workingBalance ?? 0));
						return {
							linkedAccountId,
							available,
							plan: { cardPayment: { debt, creditOverspent: 0 } },
						};
					},
				);
				return Response.json({ groups: [{ categories }] });
			}
			if (url === `/api/budgets/${BUDGET_ID}/bank-sync`) {
				return Response.json({ connections: [], links });
			}
			if (url.startsWith(`${ACCOUNTS_URL}/`) && method === "PATCH") {
				const body = JSON.parse(String(init?.body));
				patches.push({ url, body });
				current = current.map((account) =>
					url.endsWith(`/${account.id}`) ? { ...account, ...body } : account,
				);
				return Response.json(current[0]);
			}
			return Response.json({ error: `Unstubbed ${url}` }, { status: 500 });
		}),
	);
	await render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<LoanPlannerPage
					budgetId={BUDGET_ID}
					currency="USD"
					timezone="UTC"
					readOnly={readOnly}
				/>
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
	return { patches };
}

const rail = () => page.getByRole("complementary", { name: "Loans list" });
const detail = () => page.getByRole("region", { name: "Loan Detail" });
const schedule = () =>
	page.getByRole("table", { name: /^Amortization Schedule/ });
const rowTexts = () =>
	Array.from(schedule().element().querySelectorAll("tbody tr"), (row) =>
		Array.from(row.children, (cell) => cell.textContent),
	);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-01-10T12:00:00Z"));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("Loan Planner", () => {
	it("worked example: shows the payoff and the first schedule row", async () => {
		await renderPlanner();

		await expect
			.element(detail().getByTestId("loan-payoff-date"))
			.toHaveTextContent("Sep 2055");
		await expect
			.element(detail().getByTestId("loan-monthly-payment"))
			.toHaveTextContent("$2,180.00");
		expect(rowTexts()[0]).toEqual([
			"Feb 2026",
			"$2,180.00",
			"$278.23",
			"$1,481.77",
			"$420.00",
			"$284,221.77",
		]);
	});

	it("shows 12 months until the full schedule is asked for", async () => {
		await renderPlanner();

		await expect.element(schedule()).toBeVisible();
		expect(rowTexts()).toHaveLength(12);
		await detail()
			.getByRole("button", { name: "Show full schedule (356 months)" })
			.click();
		expect(rowTexts()).toHaveLength(356);
		expect(rowTexts()[355][0]).toBe("Sep 2055");
		await detail()
			.getByRole("button", { name: "Show first 12 months" })
			.click();
		expect(rowTexts()).toHaveLength(12);
	});

	it("lists open Loan Accounts with APR and balance and shows the one picked", async () => {
		await renderPlanner({
			accounts: [
				makeAccount({ budgetId: BUDGET_ID }),
				makeLoan(),
				carLoan(),
				carLoan({ id: "old", name: "Old Loan", closed: true }),
			],
		});

		const mortgage = rail().getByRole("button", { name: /^Home Mortgage/ });
		await expect.element(mortgage).toMatchTextContent("6.25% APR");
		await expect.element(mortgage).toMatchTextContent("$284,500.00");
		await expect.element(mortgage).toHaveAttribute("aria-current", "true");
		await expect.element(rail().getByText("Old Loan")).not.toBeInTheDocument();
		await expect
			.element(rail().getByText("Joint Checking"))
			.not.toBeInTheDocument();
		await expect.element(page.getByText(/Goals/)).not.toBeInTheDocument();

		await rail()
			.getByRole("button", { name: /^Car Loan/ })
			.click();

		await expect
			.element(detail().getByRole("heading", { name: "Car Loan" }))
			.toBeVisible();
		await expect
			.element(detail().getByTestId("loan-monthly-payment"))
			.toHaveTextContent("$400.00");
	});

	it("drills into a loan on a narrow screen and goes back to the list", async () => {
		await renderPlanner({ accounts: [makeLoan(), carLoan()], width: 390 });

		await expect.element(rail()).toBeVisible();
		await expect.element(detail()).not.toBeInTheDocument();

		await rail()
			.getByRole("button", { name: /^Car Loan/ })
			.click();
		await expect.element(detail()).toBeVisible();
		await expect.element(rail()).not.toBeInTheDocument();

		await page.getByRole("button", { name: "Back to Loans list" }).click();
		await expect.element(rail()).toBeVisible();
		await expect.element(detail()).not.toBeInTheDocument();
	});

	it.each([
		[
			"the payment never covers the interest",
			{ ...TERMS, minimumPayment: 100_000 },
			"No payoff date",
			"never covers more than the interest, escrow and fees",
		],
		[
			"the payoff is more than 50 years away",
			{ ...TERMS, minimumPayment: 190_500, monthlyEscrowFees: 42_000 },
			"More than 50 years",
			"isn't paid off within 50 years",
		],
	])("says so when %s", async (_, loanTerms, headline, explanation) => {
		await renderPlanner({ accounts: [makeLoan({ loanTerms })] });

		await expect
			.element(detail().getByTestId("loan-payoff-date"))
			.toHaveTextContent(headline);
		await expect.element(detail()).toMatchTextContent(explanation);
		await expect.element(schedule()).not.toBeInTheDocument();
	});

	it("asks for the terms of a loan that has none", async () => {
		await renderPlanner({
			accounts: [
				makeLoan({
					loanTerms: {
						aprBasisPoints: 0,
						minimumPayment: 0,
						monthlyEscrowFees: 0,
						paymentDueDay: 1,
					},
				}),
			],
		});

		await expect
			.element(rail().getByRole("button", { name: /^Home Mortgage/ }))
			.toMatchTextContent("No terms yet");
		await expect.element(schedule()).not.toBeInTheDocument();
		await detail().getByRole("button", { name: "Add loan terms" }).click();
		await expect
			.element(page.getByRole("dialog", { name: "Edit Account" }))
			.toBeVisible();
	});

	it("estimates interest for a loan that only lacks a minimum payment", async () => {
		await renderPlanner({
			accounts: [makeLoan({ loanTerms: { ...TERMS, minimumPayment: 0 } })],
		});

		await expect
			.element(rail().getByRole("button", { name: /^Home Mortgage/ }))
			.toMatchTextContent("6.25% APR");
		await expect
			.element(detail().getByRole("button", { name: "Add loan terms" }))
			.toBeVisible();
		await expect
			.element(detail().getByTestId("loan-estimated-interest"))
			.toHaveTextContent("$1,481.77");
	});

	it("shows a paid-off loan as paid off", async () => {
		await renderPlanner({ accounts: [makeLoan({ workingBalance: 0 })] });

		await expect.element(detail()).toMatchTextContent("Paid off");
		await expect
			.element(detail().getByTestId("loan-payoff-date"))
			.not.toBeInTheDocument();
		await expect.element(schedule()).not.toBeInTheDocument();
		await expect
			.element(detail().getByTestId("loan-estimated-interest"))
			.toHaveTextContent("$0.00");
	});

	it("leads an empty Budget to adding a Loan Account", async () => {
		await renderPlanner({ accounts: [makeAccount({ budgetId: BUDGET_ID })] });

		await page.getByRole("button", { name: "Add Loan Account" }).click();

		const dialog = page.getByRole("dialog", { name: "Add Account" });
		await expect.element(dialog).toBeVisible();
		await expect.element(dialog.getByLabelText("APR %")).toBeVisible();
	});

	it("starts from a fresh read, which posts due interest, not from a cached balance", async () => {
		const client = new QueryClient();
		client.setQueryData(queryKeys.accounts(BUDGET_ID), [
			makeLoan({ workingBalance: -10_000_000 }),
		]);
		const read = Promise.withResolvers<void>();
		await page.viewport(1280, 900);
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				if (String(input) === "/api/budgets") return Response.json([]);
				if (String(input) !== ACCOUNTS_URL) {
					return Response.json({ connections: [], links: [] });
				}
				await read.promise;
				return Response.json([makeLoan()]);
			}),
		);
		await render(
			<QueryClientProvider client={client}>
				<LoanPlannerPage
					budgetId={BUDGET_ID}
					currency="USD"
					timezone="UTC"
					readOnly={false}
				/>
			</QueryClientProvider>,
		);

		await expect.element(page.getByRole("status")).toBeVisible();
		await expect.element(page.getByText("$100,000.00")).not.toBeInTheDocument();
		read.resolve();
		await expect.element(detail()).toMatchTextContent("$284,500.00");
	});

	it("estimates this month's interest and escrow for a manual loan", async () => {
		await renderPlanner();

		await expect
			.element(detail().getByTestId("loan-estimated-interest"))
			.toHaveTextContent("$1,481.77");
		await expect
			.element(detail().getByTestId("loan-estimated-escrow"))
			.toHaveTextContent("$420.00");
		await expect.element(detail()).toMatchTextContent("Manual loan");
		await expect.element(detail()).toMatchTextContent("On by default");
	});

	it.each([
		["manual", null, true],
		["Balance Only", "balance_only", false],
		["Transactions + Balance", "transactions_and_balance", false],
	] as const)(
		"toggles auto-interest for a %s loan",
		async (label, syncMode, enabled) => {
			const { patches } = await renderPlanner({
				accounts: [makeLoan({ autoInterestEnabled: enabled })],
				links: syncMode ? [{ accountId: "mortgage", syncMode }] : [],
			});
			if (syncMode) {
				await expect.element(detail()).toMatchTextContent(`Linked · ${label}`);
				await expect.element(detail()).toMatchTextContent("Off by default");
			}
			const toggle = detail().getByRole("switch", {
				name: "Post interest automatically",
			});
			await expect
				.element(toggle)
				.toHaveAttribute("aria-checked", String(enabled));

			await toggle.click();

			await expect
				.element(toggle)
				.toHaveAttribute("aria-checked", String(!enabled));
			expect(patches).toEqual([
				{
					url: `${ACCOUNTS_URL}/mortgage`,
					body: { autoInterestEnabled: !enabled },
				},
			]);
		},
	);

	it("lets a Viewer open loans and expand the schedule with the toggle locked", async () => {
		await renderPlanner({
			accounts: [makeLoan(), carLoan()],
			readOnly: true,
		});

		await expect.element(page.getByText("View only")).toBeVisible();
		await expect
			.element(detail().getByRole("switch", { name: /Post interest/ }))
			.toBeDisabled();
		await detail()
			.getByRole("button", { name: /^Show full schedule/ })
			.click();
		expect(rowTexts()).toHaveLength(356);
		await rail()
			.getByRole("button", { name: /^Car Loan/ })
			.click();
		await expect
			.element(detail().getByRole("heading", { name: "Car Loan" }))
			.toBeVisible();
	});

	it("masks every balance, payment, interest figure and schedule cell", async () => {
		await renderPlanner({ hideAmounts: true });

		await expect.element(schedule()).toBeVisible();
		await detail()
			.getByRole("button", { name: /^Show full schedule/ })
			.click();

		// textContent and aria attributes are what screen readers announce.
		const markup = document.body.innerHTML;
		expect(markup).not.toContain("$");
		for (const figure of ["2,180", "284,500", "284,221", "1,481", "278.23"]) {
			expect(markup).not.toContain(figure);
		}
		expect(rowTexts()[0].slice(1)).toEqual(Array(5).fill("••••••"));
	});
});

const makeCard = (overrides: Partial<AccountSummary> = {}) =>
	makeAccount({
		id: "visa",
		budgetId: BUDGET_ID,
		name: "Visa",
		type: "credit_card",
		workingBalance: -400_000,
		cardTerms: { aprBasisPoints: 1999, minimumPayment: 12_000 },
		...overrides,
	}) as AccountSummary;

const visa = () => rail().getByRole("button", { name: /^Visa/ });

describe("Loan Planner credit cards", () => {
	it("worked example: a Forecast card carries everything it owes", async () => {
		await renderPlanner({ accounts: [makeCard()] });

		await expect.element(visa()).toMatchTextContent("19.99% APR");
		await expect.element(visa()).toMatchTextContent("$4,000.00");
		await expect
			.element(detail().getByTestId("loan-monthly-payment"))
			.toHaveTextContent("$120.00");
		await expect.element(detail()).toMatchTextContent("$4,000.00");
		await expect.element(schedule()).toBeVisible();
		expect(rowTexts()[0]).toEqual([
			"Feb 2026",
			"$120.00",
			"$53.37",
			"$66.63",
			"$3,946.63",
		]);
	});

	it("has no escrow or auto-interest controls", async () => {
		await renderPlanner({ accounts: [makeCard()] });

		await expect.element(schedule()).toBeVisible();
		await expect.element(detail()).not.toMatchTextContent(/escrow|due day/i);
		await expect.element(detail().getByRole("switch")).not.toBeInTheDocument();
	});

	it("worked example: a Zero-Based card carries what isn't set aside", async () => {
		await renderPlanner({
			accounts: [makeCard({ linkedCategoryId: "visa-payment" })],
			setAside: { visa: 150_000 },
		});

		await expect.element(visa()).toMatchTextContent("$2,500.00");
		await expect.element(detail()).toMatchTextContent("$2,500.00");
	});

	it.each([
		["is fully set aside", -400_000, 400_000],
		["has more than enough set aside", -400_000, 450_000],
		["owes nothing", 0, 0],
	])("leaves out a card that %s", async (_, workingBalance, available) => {
		await renderPlanner({
			accounts: [
				makeLoan(),
				makeCard({ workingBalance, linkedCategoryId: "visa-payment" }),
			],
			setAside: { visa: available },
		});

		await expect
			.element(rail().getByRole("button", { name: /^Home Mortgage/ }))
			.toBeVisible();
		await expect.element(visa()).not.toBeInTheDocument();
	});

	it.each([
		// $1,500.00 paid from checking next month is still set aside today.
		["a payment dated next month", -250_000, 150_000, "$2,500.00"],
		["a payment of all that's set aside", -200_000, 200_000, "$2,000.00"],
	])(
		"takes a Zero-Based card's debt and set-aside cash from this month, despite %s",
		async (_, workingBalance, available, carried) => {
			await renderPlanner({
				accounts: [
					makeCard({ workingBalance, linkedCategoryId: "visa-payment" }),
				],
				setAside: { visa: available },
				owedThisMonth: { visa: 400_000 },
			});

			await expect.element(visa()).toMatchTextContent(carried);
			await expect.element(detail()).toMatchTextContent(carried);
		},
	);

	it("leaves out a fully covered card despite a purchase dated next month", async () => {
		await renderPlanner({
			accounts: [
				makeLoan(),
				makeCard({
					workingBalance: -450_000,
					linkedCategoryId: "visa-payment",
				}),
			],
			setAside: { visa: 400_000 },
			owedThisMonth: { visa: 400_000 },
		});

		await expect
			.element(rail().getByRole("button", { name: /^Home Mortgage/ }))
			.toBeVisible();
		await expect.element(visa()).not.toBeInTheDocument();
	});

	it("counts an overdrawn payment Category as nothing set aside", async () => {
		await renderPlanner({
			accounts: [makeCard({ linkedCategoryId: "visa-payment" })],
			setAside: { visa: -5_000 },
		});

		await expect.element(visa()).toMatchTextContent("$4,000.00");
	});

	it("lists a card without terms and prompts for them", async () => {
		await renderPlanner({ accounts: [makeCard({ cardTerms: null })] });

		await expect.element(visa()).toMatchTextContent("No terms yet");
		await expect.element(schedule()).not.toBeInTheDocument();
		await detail().getByRole("button", { name: "Add card terms" }).click();
		await expect
			.element(
				page
					.getByRole("dialog", { name: "Edit Account" })
					.getByRole("group", { name: "Card terms" }),
			)
			.toBeVisible();
	});

	it("leaves a Viewer nothing to change on a card without terms", async () => {
		await renderPlanner({
			accounts: [makeCard({ cardTerms: null })],
			readOnly: true,
		});

		await expect
			.element(detail())
			.toMatchTextContent("An Owner or Editor can add them");
		await expect
			.element(detail().getByRole("button", { name: "Add card terms" }))
			.not.toBeInTheDocument();
	});

	it("masks a card's balance and minimum payment under Hide Amounts", async () => {
		await renderPlanner({ accounts: [makeCard()], hideAmounts: true });

		await expect.element(visa()).toBeVisible();
		await expect
			.element(page.getByText(/4,000|120\.00/))
			.not.toBeInTheDocument();
	});
});

describe("Paired Category footer", () => {
	const footer = () =>
		detail().getByRole("region", { name: "Paired Category" });
	const pairedLoan = () => carLoan({ pairedCategoryId: "car-payment" });

	it("shows the Category and its Target, and unpairs", async () => {
		const { patches } = await renderPlanner({
			accounts: [pairedLoan()],
			pairing: { carTarget: 50_000 },
		});

		await expect.element(footer()).toMatchTextContent("Car Payment");
		await expect.element(footer()).toMatchTextContent("Monthly Debt Payment");
		await expect
			.element(footer().getByTestId("loan-paired-target"))
			.toHaveTextContent("$500.00");
		await expect.element(footer()).toMatchTextContent("Due day 15");

		await footer().getByRole("button", { name: "Unpair" }).click();

		await expect.poll(() => patches).toHaveLength(1);
		expect(patches[0]).toEqual({
			url: `${ACCOUNTS_URL}/car`,
			body: { pairing: null },
		});
	});

	it("offers to pair a loan that has none", async () => {
		const { patches } = await renderPlanner({
			accounts: [carLoan()],
			pairing: {},
		});

		await footer().getByRole("button", { name: "Pair a Category" }).click();
		const dialog = page.getByRole("dialog", { name: "Edit Account" });
		await dialog.getByRole("combobox", { name: "Category" }).click();
		await page.getByRole("option", { name: "Car Payment" }).click();
		await dialog.getByRole("button", { name: "Save Changes" }).click();

		await expect.poll(() => patches).toHaveLength(1);
		expect(patches[0].body).toMatchObject({
			pairing: { categoryId: "car-payment" },
		});
	});

	it("shows a Viewer the pairing without controls", async () => {
		await renderPlanner({
			accounts: [pairedLoan()],
			pairing: {},
			readOnly: true,
		});

		await expect.element(footer()).toMatchTextContent("Car Payment");
		await expect
			.element(footer())
			.toMatchTextContent("Only Owners and Editors");
		await expect.element(footer().getByRole("button")).not.toBeInTheDocument();
	});

	it("masks the Target amount and locks pairing under Hide Amounts", async () => {
		await renderPlanner({
			accounts: [pairedLoan()],
			pairing: {},
			hideAmounts: true,
		});

		await expect
			.element(footer().getByTestId("loan-paired-target"))
			.toHaveTextContent("••••••");
		await expect
			.element(footer().getByRole("button", { name: "Change pairing" }))
			.toBeDisabled();
		await expect
			.element(footer().getByRole("button", { name: "Unpair" }))
			.toBeEnabled();
	});

	it("isn't there in Forecast Mode", async () => {
		await renderPlanner({
			accounts: [carLoan()],
			pairing: { mode: "forecast" },
		});

		await expect.element(detail()).toMatchTextContent("Interest and Escrow");
		await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/budgets"));
		await expect.element(footer()).not.toBeInTheDocument();
	});
});
