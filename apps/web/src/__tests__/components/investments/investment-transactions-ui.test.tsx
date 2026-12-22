import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { InvestmentAccountDetailView } from "@/components/investments/investment-account-detail";
import type {
	HoldingDto,
	HoldingsCsvPreview,
	InvestmentAccountDetail,
	InvestmentTransactionDto,
} from "@/lib/contracts/investments";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";
import { makeAccount } from "../../account-fixture";
import { BANK_SYNC_URL, bankSyncOverview } from "../bank-sync-fixtures";
import { MARKET_DATA_URL, marketDataSettings } from "../market-data-fixtures";

const ACCOUNT_URL = "/api/budgets/b1/investments/inv-1";

const acme: HoldingDto = {
	id: "h-acme",
	accountId: "inv-1",
	symbol: "ACME",
	name: "Acme Corp",
	assetClass: "us_equity",
	quantity: "20",
	averageCostBasis: 5_517,
	quoteCurrency: "USD",
	pricingSource: "manual",
	manualPrice: 7_000,
	externalHoldingId: null,
	effectivePrice: 7_000,
	priceUnavailable: false,
	fxRate: "1",
	fxUnavailable: false,
	fxRateDate: null,
	fxRateStale: false,
	marketValue: 140_000,
	totalCostBasis: 110_340,
	unrealizedGainLoss: 29_660,
	unrealizedGainLossPercent: "26.88",
	createdAt: "2026-03-01T00:00:00.000Z",
	updatedAt: "2026-03-01T00:00:00.000Z",
};

const sap: HoldingDto = {
	...acme,
	id: "h-sap",
	symbol: "SAP",
	name: "SAP SE",
	assetClass: "intl_equity",
	quoteCurrency: "EUR",
};

const toyota: HoldingDto = {
	...acme,
	id: "h-7203",
	symbol: "7203",
	name: "Toyota Motor",
	assetClass: "intl_equity",
	quoteCurrency: "JPY",
};

function buildDetail(): InvestmentAccountDetail {
	return {
		account: makeAccount({
			id: "inv-1",
			budgetId: "b1",
			name: "Taxable Brokerage",
			type: "inv_brokerage",
			onBudget: false,
			valuationMode: "holdings",
			cashSettlementBalance: 908_300,
			workingBalance: 1_048_300,
			clearedBalance: 1_048_300,
		}),
		budgetCurrency: "USD",
		valuationMode: "holdings",
		cashSettlementBalance: 908_300,
		ledgerBalance: 0,
		holdingsMarketValue: 140_000,
		holdingsValuationTotal: 1_048_300,
		totalCostBasis: 110_340,
		unrealizedGainLoss: 29_660,
		unrealizedGainLossPercent: "26.88",
		unpricedHoldingsCount: 0,
		fxUnavailableCount: 0,
		holdings: [acme, sap, toyota],
		allocation: [],
	};
}

const sell: InvestmentTransactionDto = {
	id: "t-sell",
	accountId: "inv-1",
	holdingId: "h-acme",
	holdingSymbol: "ACME",
	holdingName: "Acme Corp",
	date: "2026-03-05",
	kind: "sell",
	quantity: "10",
	unitPrice: 7_000,
	totalAmount: 70_000,
	fees: 200,
	currency: "USD",
	memo: "Rebalance",
	createdAt: "2026-03-05T00:00:00.000Z",
	updatedAt: "2026-03-05T00:00:00.000Z",
};

const csvPreview: HoldingsCsvPreview = {
	rows: [
		{
			rowNumber: 2,
			action: "update",
			holdingId: "h-acme",
			symbol: "ACME",
			name: "Acme Corp",
			assetClass: "us_equity",
			quantity: "25",
			averageCostBasis: 6_000,
			quoteCurrency: "USD",
			manualPrice: 7_500,
			errors: [],
		},
		{
			rowNumber: 3,
			action: null,
			holdingId: null,
			symbol: "BAD",
			name: "Bad Row",
			assetClass: null,
			quantity: "1",
			averageCostBasis: 100,
			quoteCurrency: "USD",
			manualPrice: null,
			errors: ['Unsupported asset class "stocks"'],
		},
	],
	createCount: 0,
	updateCount: 1,
	errorCount: 1,
};

interface RecordedRequest {
	url: string;
	method: string;
	body?: unknown;
}

function stubApi(transactions: InvestmentTransactionDto[] = [sell]) {
	let list = [...transactions];
	let preview = csvPreview;
	const requests: RecordedRequest[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			requests.push({ url, method, body });
			if (url === ACCOUNT_URL) return Response.json(buildDetail());
			if (url === MARKET_DATA_URL) return Response.json(marketDataSettings());
			if (url === BANK_SYNC_URL) return Response.json(bankSyncOverview());
			if (url === `${ACCOUNT_URL}/transactions` && method === "GET") {
				return Response.json(list);
			}
			if (url === `${ACCOUNT_URL}/transactions` && method === "POST") {
				const created: InvestmentTransactionDto = {
					...sell,
					id: "t-new",
					kind: body.kind,
					date: body.date,
					quantity: body.quantity,
					unitPrice: body.unitPrice,
					totalAmount: 50_000,
					fees: body.fees,
					memo: null,
				};
				list = [created, ...list];
				return Response.json(created, { status: 201 });
			}
			if (url === `${ACCOUNT_URL}/transactions/t-sell` && method === "DELETE") {
				list = list.filter((t) => t.id !== "t-sell");
				return Response.json({ ok: true });
			}
			if (url === `${ACCOUNT_URL}/holdings-import/preview`) {
				return Response.json(preview);
			}
			if (url === `${ACCOUNT_URL}/holdings-import`) {
				return Response.json({
					importedCount: 1,
					createdCount: 0,
					updatedCount: 1,
				});
			}
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return {
		requests,
		setPreview: (next: HoldingsCsvPreview) => {
			preview = next;
		},
	};
}

async function renderDetail({
	readOnly = false,
	hideAmounts = false,
}: {
	readOnly?: boolean;
	hideAmounts?: boolean;
} = {}) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<HideAmountsProvider hideAmounts={hideAmounts}>
					<InvestmentAccountDetailView
						budgetId="b1"
						accountId="inv-1"
						readOnly={readOnly}
					/>
				</HideAmountsProvider>
			</QueryClientProvider>
		),
	});
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({ getParentRoute: () => root, path: "/" }),
		]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	await render(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

describe("Investment Transactions tab and Import CSV Holdings dialog", () => {
	it("lists, records and audit-only deletes investment transactions", async () => {
		const { requests } = stubApi();
		await renderDetail();

		await page.getByRole("tab", { name: "Investment Transactions" }).click();
		const row = page.getByTestId("investment-transaction-row-t-sell");
		await expect.element(row).toMatchTextContent(/Sell/);
		await expect.element(row).toMatchTextContent(/ACME/);
		await expect
			.element(page.getByTestId("investment-transaction-qty-t-sell"))
			.toHaveTextContent("10");
		await expect
			.element(page.getByTestId("investment-transaction-price-t-sell"))
			.toHaveTextContent("$70.00");
		await expect
			.element(page.getByTestId("investment-transaction-fees-t-sell"))
			.toHaveTextContent("$2.00");
		await expect
			.element(page.getByTestId("investment-transaction-total-t-sell"))
			.toHaveTextContent("$700.00");
		await expect
			.element(page.getByTestId("investment-transactions-delete-note"))
			.toMatchTextContent(/not reversed/i);

		await page.getByRole("button", { name: "Record Transaction" }).click();
		const dialog = page.getByRole("dialog", { name: "Record Transaction" });
		await dialog.getByLabelText("Holding").click();
		await page.getByRole("option", { name: "ACME — Acme Corp" }).click();
		await dialog.getByLabelText("Date").fill("2026-03-10");
		await dialog.getByLabelText("Quantity").fill("5");
		await dialog.getByLabelText(/Unit Price/).fill("100.00");
		await dialog.getByLabelText(/Fees/).fill("1.50");
		await dialog.getByRole("button", { name: "Record" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		await expect
			.element(page.getByTestId("investment-transaction-row-t-new"))
			.toBeVisible();
		expect(
			requests.find(
				(r) => r.method === "POST" && r.url.endsWith("/transactions"),
			)?.body,
		).toEqual({
			kind: "buy",
			date: "2026-03-10",
			holdingId: "h-acme",
			quantity: "5",
			unitPrice: 10_000,
			fees: 150,
			adjustCashSettlement: true,
			memo: null,
		});

		await page
			.getByRole("button", { name: "Delete transaction Sell ACME 2026-03-05" })
			.click();
		await expect
			.element(page.getByTestId("investment-transaction-row-t-sell"))
			.not.toBeInTheDocument();
	});

	it("records a foreign-currency dividend without moving cash settlement", async () => {
		const { requests } = stubApi();
		await renderDetail();

		await page.getByRole("tab", { name: "Investment Transactions" }).click();
		await page.getByRole("button", { name: "Record Transaction" }).click();
		const dialog = page.getByRole("dialog", { name: "Record Transaction" });
		await dialog.getByLabelText("Type").click();
		await page.getByRole("option", { name: "Dividend" }).click();
		await dialog.getByLabelText("Holding").click();
		await page.getByRole("option", { name: "SAP — SAP SE" }).click();
		await expect
			.element(dialog.getByTestId("investment-transaction-foreign-note"))
			.toMatchTextContent(/Cash settlement is in USD.*EUR/);
		await expect
			.element(
				dialog.getByRole("checkbox", {
					name: "Settle through the cash settlement balance",
				}),
			)
			.toBeDisabled();
		await dialog.getByLabelText("Date").fill("2026-03-12");
		await dialog.getByLabelText(/Amount \(EUR\)/).fill("12.00");
		await dialog.getByRole("button", { name: "Record" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(
			requests.find(
				(r) => r.method === "POST" && r.url.endsWith("/transactions"),
			)?.body,
		).toEqual({
			kind: "dividend",
			date: "2026-03-12",
			holdingId: "h-sap",
			totalAmount: 1_200,
			fees: 0,
			adjustCashSettlement: false,
			memo: null,
		});
	});

	it("records a withdrawal in the budget currency after a foreign Holding was selected", async () => {
		const { requests } = stubApi();
		await renderDetail();

		await page.getByRole("tab", { name: "Investment Transactions" }).click();
		await page.getByRole("button", { name: "Record Transaction" }).click();
		const dialog = page.getByRole("dialog", { name: "Record Transaction" });
		await dialog.getByLabelText("Holding").click();
		await page.getByRole("option", { name: "7203 — Toyota Motor" }).click();
		await expect
			.element(dialog.getByLabelText("Unit Price (JPY)"))
			.toBeVisible();

		await dialog.getByLabelText("Type").click();
		await page.getByRole("option", { name: "Withdrawal" }).click();
		await dialog.getByLabelText("Date").fill("2026-03-12");
		await dialog.getByLabelText("Amount (USD)").fill("500");
		await dialog.getByRole("button", { name: "Record" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(
			requests.find(
				(r) => r.method === "POST" && r.url.endsWith("/transactions"),
			)?.body,
		).toEqual({
			kind: "withdrawal",
			date: "2026-03-12",
			totalAmount: 50_000,
			fees: 0,
			memo: null,
		});
	});

	it("previews a Holdings CSV with row errors, blocks import until fixed, then imports", async () => {
		const { requests, setPreview } = stubApi();
		await renderDetail();

		await page.getByRole("button", { name: "Import CSV Holdings" }).click();
		const dialog = page.getByRole("dialog", { name: "Import CSV Holdings" });
		await dialog
			.getByLabelText(/CSV Content/)
			.fill(
				"symbol,name,asset_class,quantity,average_cost_basis,quote_currency,manual_price\nACME,Acme Corp,us_equity,25,60,USD,75",
			);
		await dialog.getByRole("button", { name: "Preview" }).click();

		await expect
			.element(dialog.getByTestId("holdings-csv-preview-row-2"))
			.toMatchTextContent(/Update.*ACME.*25.*\$60\.00.*\$75\.00/);
		await expect
			.element(dialog.getByTestId("holdings-csv-preview-row-3"))
			.toMatchTextContent(/Row 3.*Unsupported asset class "stocks"/);
		await expect
			.element(dialog.getByRole("button", { name: /^Import/ }))
			.toBeDisabled();

		setPreview({ ...csvPreview, rows: [csvPreview.rows[0]], errorCount: 0 });
		await dialog.getByRole("button", { name: "Preview" }).click();
		await dialog.getByRole("button", { name: "Import 1 holding" }).click();
		await expect
			.element(dialog.getByTestId("holdings-csv-import-success"))
			.toHaveTextContent("Imported 1 holding (0 added, 1 updated).");
		expect(
			requests.filter((r) => r.url.endsWith("/holdings-import")),
		).toHaveLength(1);
	});

	it("is read-only for a Viewer", async () => {
		stubApi();
		await renderDetail({ readOnly: true });

		await expect
			.element(page.getByRole("button", { name: "Import CSV Holdings" }))
			.not.toBeInTheDocument();
		await page.getByRole("tab", { name: "Investment Transactions" }).click();
		await expect
			.element(page.getByTestId("investment-transaction-row-t-sell"))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Record Transaction" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: /Delete transaction/ }))
			.not.toBeInTheDocument();
	});

	it("masks transaction quantities, prices, fees and totals and locks CSV import under Hide Amounts", async () => {
		stubApi();
		await renderDetail({ hideAmounts: true });

		await page.getByRole("tab", { name: "Investment Transactions" }).click();
		for (const field of ["qty", "price", "fees", "total"]) {
			await expect
				.element(page.getByTestId(`investment-transaction-${field}-t-sell`))
				.toHaveTextContent(AMOUNT_MASK);
		}
		await expect
			.element(page.getByRole("button", { name: "Record Transaction" }))
			.not.toBeInTheDocument();

		// A CSV import overwrites Holding amounts, so it locks like Add Holding.
		await page.getByRole("tab", { name: "Holdings" }).click();
		await expect
			.element(page.getByTestId("holding-qty-h-acme"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByRole("button", { name: "Import CSV Holdings" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Add Holding" }))
			.not.toBeInTheDocument();
	});
});
