import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { LoanPlannerPage } from "@/components/loans/loan-planner-page";
import type { BankAccountLinkDto } from "@/lib/contracts/bank-sync";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { HideAmountsProvider } from "@/lib/hide-amounts";
import { makeAccount } from "../../account-fixture";
import { pairingResponses } from "../../loan-pairing-fixture";

export const BUDGET_ID = "budget-1";
export const ACCOUNTS_URL = `/api/budgets/${BUDGET_ID}/accounts`;

export const TERMS = {
	aprBasisPoints: 625,
	minimumPayment: 218_000,
	monthlyEscrowFees: 42_000,
	paymentDueDay: 1,
};

export function makeLoan(
	overrides: Partial<AccountSummary> = {},
): AccountSummary {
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

export const carLoan = (overrides: Partial<AccountSummary> = {}) =>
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

export async function renderPlanner({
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
	const methods: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			methods.push(method);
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
	return { patches, methods };
}

export const rail = () =>
	page.getByRole("complementary", { name: "Loans list" });
export const detail = () => page.getByRole("region", { name: "Loan Detail" });
export const schedule = () =>
	page.getByRole("table", { name: /^Amortization Schedule/ });
export const rowTexts = () =>
	Array.from(schedule().element().querySelectorAll("tbody tr"), (row) =>
		Array.from(row.children, (cell) => cell.textContent),
	);
