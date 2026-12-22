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
import { InvestmentsPortfolio } from "@/components/investments/investments-portfolio";
import type { BankConnectionDto } from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";
import type {
	HoldingDto,
	InvestmentAccountDetail,
	InvestmentPortfolioSummary,
} from "@/lib/contracts/investments";
import { AMOUNT_MASK, HideAmountsProvider } from "@/lib/hide-amounts";
import { makeAccount } from "../../account-fixture";
import { BANK_SYNC_URL, bankSyncOverview } from "../bank-sync-fixtures";
import { MARKET_DATA_URL, marketDataSettings } from "../market-data-fixtures";
import {
	makeConnection,
	makeLink,
} from "../settings/bank-sync-settings-harness";

function buildWorkedExampleDetail(
	overrides: Partial<InvestmentAccountDetail> = {},
): InvestmentAccountDetail {
	const valuationMode = overrides.valuationMode ?? "holdings";
	const cashSettlementBalance = overrides.cashSettlementBalance ?? 2_500;
	const ledgerBalance = overrides.ledgerBalance ?? 50_000;
	const holdingsMarketValue = 987_654;
	const holdingsValuationTotal = holdingsMarketValue + cashSettlementBalance;
	const workingBalance =
		valuationMode === "holdings" ? holdingsValuationTotal : ledgerBalance;

	const btc: HoldingDto = {
		id: "h-btc",
		accountId: "inv-crypto",
		symbol: "BTC",
		name: "Bitcoin",
		assetClass: "crypto",
		quantity: "0.12345678",
		averageCostBasis: 6_000_000,
		quoteCurrency: "USD",
		pricingSource: "manual",
		manualPrice: 8_000_000,
		externalHoldingId: null,
		effectivePrice: 8_000_000,
		priceUnavailable: false,
		fxRate: "1",
		fxUnavailable: false,
		fxRateDate: null,
		fxRateStale: false,
		marketValue: 987_654,
		totalCostBasis: 740_741,
		unrealizedGainLoss: 246_913,
		unrealizedGainLossPercent: "33.33",
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-03-01T00:00:00.000Z",
	};

	const customAsset: HoldingDto = {
		id: "h-custom",
		accountId: "inv-crypto",
		symbol: null,
		name: "Stable Value Fund",
		assetClass: "fixed_income",
		quantity: "12.345678",
		averageCostBasis: 10_000,
		quoteCurrency: "EUR",
		pricingSource: "market",
		manualPrice: null,
		externalHoldingId: null,
		effectivePrice: null,
		priceUnavailable: true,
		fxRate: null,
		fxUnavailable: true,
		fxRateDate: null,
		fxRateStale: false,
		marketValue: null,
		totalCostBasis: null,
		unrealizedGainLoss: null,
		unrealizedGainLossPercent: null,
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-03-01T00:00:00.000Z",
	};

	return {
		account: makeAccount({
			id: "inv-crypto",
			budgetId: "b1",
			name: "Crypto Vault",
			type: "inv_crypto",
			onBudget: false,
			notes: "Hardware wallet",
			valuationMode,
			cashSettlementBalance,
			workingBalance,
			clearedBalance: workingBalance,
		}),
		budgetCurrency: "USD",
		valuationMode,
		cashSettlementBalance,
		ledgerBalance,
		holdingsMarketValue,
		holdingsValuationTotal,
		totalCostBasis: 740_741,
		unrealizedGainLoss: 246_913,
		unrealizedGainLossPercent: "33.33",
		unpricedHoldingsCount: 1,
		fxUnavailableCount: 1,
		holdings: [btc, customAsset],
		allocation: [
			{
				assetClass: "crypto",
				label: "Cryptocurrency",
				marketValue: 987_654,
				percentage: "100.00",
			},
		],
		...overrides,
	};
}

function buildSapHolding(overrides: Partial<HoldingDto> = {}): HoldingDto {
	return {
		id: "h-sap",
		accountId: "inv-crypto",
		symbol: "SAP",
		name: "SAP SE",
		assetClass: "intl_equity",
		quantity: "2.5",
		averageCostBasis: 8_000,
		quoteCurrency: "EUR",
		pricingSource: "manual",
		manualPrice: 10_000,
		externalHoldingId: null,
		effectivePrice: 10_000,
		priceUnavailable: false,
		fxRate: "1.1",
		fxUnavailable: false,
		fxRateDate: "2026-12-14",
		fxRateStale: false,
		marketValue: 27_500,
		totalCostBasis: 22_000,
		unrealizedGainLoss: 5_500,
		unrealizedGainLossPercent: "25.00",
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-03-01T00:00:00.000Z",
		...overrides,
	};
}

function stubDetailWith(holdings: HoldingDto[]) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url === "/api/budgets/b1/investments/inv-crypto") {
				return Response.json(buildWorkedExampleDetail({ holdings }));
			}
			if (url === MARKET_DATA_URL) return Response.json(marketDataSettings());
			if (url === BANK_SYNC_URL) return Response.json(bankSyncOverview());
			throw new Error(`Unexpected request ${url}`);
		}),
	);
}

function buildPortfolio(): InvestmentPortfolioSummary {
	return {
		budgetCurrency: "USD",
		totalValue: 1_240_154,
		totalHoldingsValue: 987_654,
		totalCashSettlement: 2_500,
		totalCostBasis: 740_741,
		totalUnrealizedGainLoss: 246_913,
		totalUnrealizedGainLossPercent: "33.33",
		unpricedHoldingsCount: 0,
		fxUnavailableCount: 0,
		accounts: [
			{
				id: "inv-crypto",
				name: "Crypto Vault",
				type: "inv_crypto",
				closed: false,
				notes: null,
				valuationMode: "holdings",
				cashSettlementBalance: 2_500,
				ledgerBalance: 50_000,
				workingBalance: 990_154,
				holdingsMarketValue: 987_654,
				totalCostBasis: 740_741,
				unrealizedGainLoss: 246_913,
				unrealizedGainLossPercent: "33.33",
				holdingsCount: 1,
				pricedHoldingsCount: 1,
				unpricedHoldingsCount: 0,
				fxUnavailableCount: 0,
			},
			{
				id: "inv-401k",
				name: "Work 401k",
				type: "inv_401k_403b",
				closed: false,
				notes: null,
				valuationMode: "balance_only",
				cashSettlementBalance: 0,
				ledgerBalance: 250_000,
				workingBalance: 250_000,
				holdingsMarketValue: 0,
				totalCostBasis: 0,
				unrealizedGainLoss: 0,
				unrealizedGainLossPercent: null,
				holdingsCount: 0,
				pricedHoldingsCount: 0,
				unpricedHoldingsCount: 0,
				fxUnavailableCount: 0,
			},
		],
		allocation: [
			{
				assetClass: "crypto",
				label: "Cryptocurrency",
				marketValue: 987_654,
				percentage: "100.00",
			},
		],
	};
}

async function renderWithRouter(
	element: React.ReactElement,
	{ hideAmounts = false }: { hideAmounts?: boolean } = {},
) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<HideAmountsProvider hideAmounts={hideAmounts}>
					{element}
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
			createRoute({ getParentRoute: () => root, path: "/" }),
			budgetRoute.addChildren([
				createRoute({ getParentRoute: () => budgetRoute, path: "investments" }),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "investments/$accountId",
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "accounts/$accountId",
				}),
				createRoute({
					getParentRoute: () => budgetRoute,
					path: "settings/bank-sync",
				}),
			]),
		]),
		history: createMemoryHistory({
			initialEntries: ["/budgets/b1/investments/inv-crypto"],
		}),
	});
	await render(<RouterProvider router={router} />);
	return router;
}

afterEach(() => vi.unstubAllGlobals());

describe("Investments Portfolio & Account Detail UI", () => {
	it("renders Portfolio summary, allocation SVG, and hides Add Investment Account for Viewer", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url === "/api/budgets/b1/investments") {
					return Response.json(buildPortfolio());
				}
				if (url === MARKET_DATA_URL) return Response.json(marketDataSettings());
				if (url === BANK_SYNC_URL) return Response.json(bankSyncOverview());
				throw new Error(`Unexpected request ${url}`);
			}),
		);

		await renderWithRouter(
			<InvestmentsPortfolio budgetId="b1" currency="USD" readOnly={true} />,
		);

		await expect
			.element(page.getByTestId("portfolio-total-value"))
			.toHaveTextContent("$12,401.54");
		await expect
			.element(page.getByTestId("asset-allocation-svg"))
			.toBeVisible();
		await expect
			.element(page.getByRole("link", { name: "Crypto Vault" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("link", { name: "Work 401k" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /Add Investment Account/ }))
			.not.toBeInTheDocument();
	});

	it("supports Holdings CRUD, valuation mode toggle, cash settlement edit, and Balance History tab", async () => {
		let currentDetail = buildWorkedExampleDetail();
		const requests: Array<{ url: string; method: string; body?: unknown }> = [];

		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				const method = init?.method ?? "GET";
				const body = init?.body ? JSON.parse(String(init.body)) : undefined;
				requests.push({ url, method, body });

				if (url === "/api/budgets/b1/investments/inv-crypto") {
					if (method === "PATCH") {
						currentDetail = buildWorkedExampleDetail({
							valuationMode: body.valuationMode ?? currentDetail.valuationMode,
							cashSettlementBalance:
								body.cashSettlementBalance ??
								currentDetail.cashSettlementBalance,
						});
						return Response.json(currentDetail);
					}
					return Response.json(currentDetail);
				}
				if (
					url === "/api/budgets/b1/investments/inv-crypto/holdings" &&
					method === "POST"
				) {
					const created: HoldingDto = {
						id: "h-new",
						accountId: "inv-crypto",
						symbol: body.symbol ?? null,
						name: body.name,
						assetClass: body.assetClass,
						quantity: body.quantity,
						averageCostBasis: body.averageCostBasis,
						quoteCurrency: body.quoteCurrency ?? "USD",
						pricingSource: body.pricingSource ?? "manual",
						manualPrice: body.manualPrice ?? null,
						externalHoldingId: null,
						effectivePrice: body.manualPrice ?? null,
						priceUnavailable: false,
						fxRate: "1",
						fxUnavailable: false,
						fxRateDate: null,
						fxRateStale: false,
						marketValue: 100_000,
						totalCostBasis: 80_000,
						unrealizedGainLoss: 20_000,
						unrealizedGainLossPercent: "25.00",
						createdAt: "2026-03-02T00:00:00.000Z",
						updatedAt: "2026-03-02T00:00:00.000Z",
					};
					currentDetail = {
						...currentDetail,
						holdings: [...currentDetail.holdings, created],
					};
					return Response.json(created, { status: 201 });
				}
				if (
					url === "/api/budgets/b1/investments/inv-crypto/holdings/h-btc" &&
					method === "DELETE"
				) {
					currentDetail = {
						...currentDetail,
						holdings: currentDetail.holdings.filter((h) => h.id !== "h-btc"),
					};
					return Response.json({ ok: true });
				}
				if (url === "/api/budgets/b1/accounts/inv-crypto/snapshots") {
					return Response.json([
						{
							id: "snap-1",
							accountId: "inv-crypto",
							date: "2026-03-01",
							balance: 990_154,
							source: "valuation",
							createdAt: "2026-03-01T00:00:00.000Z",
							updatedAt: "2026-03-01T00:00:00.000Z",
						},
					]);
				}
				if (url === MARKET_DATA_URL) return Response.json(marketDataSettings());
				if (url === BANK_SYNC_URL) return Response.json(bankSyncOverview());
				throw new Error(`Unexpected request ${method} ${url}`);
			}),
		);

		await renderWithRouter(
			<InvestmentAccountDetailView
				budgetId="b1"
				accountId="inv-crypto"
				readOnly={false}
			/>,
		);

		// Worked example numbers render in Holdings mode
		await expect
			.element(page.getByTestId("investment-working-balance"))
			.toHaveTextContent("$9,901.54");
		await expect
			.element(page.getByTestId("holding-qty-h-btc"))
			.toHaveTextContent("0.12345678");
		await expect
			.element(page.getByTestId("holding-value-h-btc"))
			.toHaveTextContent("$9,876.54");
		await expect
			.element(page.getByTestId("holding-gain-h-btc"))
			.toMatchTextContent(/\+\$2,469\.13.*\+33\.33%/);

		// Unpriced market + foreign-currency badges render gracefully
		await expect
			.element(page.getByTestId("holding-price-h-custom"))
			.toHaveTextContent("Price unavailable");
		await expect
			.element(page.getByTestId("holding-value-h-custom"))
			.toHaveTextContent("FX unavailable");

		// Switch to Balance Only mode
		await page
			.getByTestId("valuation-mode-toggle")
			.getByRole("button", { name: "Balance Only" })
			.click();
		await expect
			.element(page.getByTestId("investment-working-balance"))
			.toHaveTextContent("$500.00");
		await expect.element(page.getByTestId("balance-only-notice")).toBeVisible();

		// Switch back to Holdings mode
		await page
			.getByTestId("valuation-mode-toggle")
			.getByRole("button", { name: "Holdings" })
			.click();
		await expect
			.element(page.getByTestId("investment-working-balance"))
			.toHaveTextContent("$9,901.54");

		// Edit Cash Settlement Balance inline
		await page
			.getByRole("button", { name: "Edit cash settlement balance" })
			.click();
		await page.getByLabelText("Cash settlement balance").fill("100.00");
		await page
			.getByTestId("cash-settlement-form")
			.getByRole("button", { name: "Save" })
			.click();
		await expect
			.element(page.getByTestId("cash-settlement-value"))
			.toHaveTextContent("$100.00");

		// Add a holding via dialog
		await page.getByRole("button", { name: "Add Holding" }).click();
		const dialog = page.getByRole("dialog", { name: "Add Holding" });
		await dialog.getByLabelText("Symbol (Optional)").fill("VTI");
		await dialog.getByLabelText("Holding Name").fill("Vanguard Total Market");
		await dialog.getByLabelText("Quantity").fill("4");
		await dialog.getByLabelText(/Average Cost Basis/).fill("200.00");
		await dialog.getByLabelText(/Manual Price/).fill("250.00");
		await dialog.getByRole("button", { name: "Add Holding" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		await expect.element(page.getByText("Vanguard Total Market")).toBeVisible();

		// Delete a holding
		await page.getByRole("button", { name: "Delete holding Bitcoin" }).click();
		await expect
			.element(page.getByTestId("holding-row-h-btc"))
			.not.toBeInTheDocument();

		// Balance History tab renders AccountBalanceHistory snapshots
		await page.getByRole("tab", { name: "Balance History" }).click();
		await expect.element(page.getByText("2026-03-01")).toBeVisible();
		await expect.element(page.getByText("$9,901.54")).toBeVisible();

		expect(
			requests.some(
				(r) =>
					r.url === "/api/budgets/b1/investments/inv-crypto" &&
					r.method === "PATCH" &&
					(r.body as { valuationMode?: string }).valuationMode ===
						"balance_only",
			),
		).toBe(true);
	});

	it("renders strictly read-only controls for Viewer even when Hide Amounts is off", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url === "/api/budgets/b1/investments/inv-crypto") {
					return Response.json(buildWorkedExampleDetail());
				}
				if (url === MARKET_DATA_URL) return Response.json(marketDataSettings());
				if (url === BANK_SYNC_URL) return Response.json(bankSyncOverview());
				throw new Error(`Unexpected request ${url}`);
			}),
		);

		await renderWithRouter(
			<InvestmentAccountDetailView
				budgetId="b1"
				accountId="inv-crypto"
				readOnly={true}
			/>,
			{ hideAmounts: false },
		);

		await expect
			.element(page.getByTestId("investment-working-balance"))
			.toHaveTextContent("$9,901.54");
		await expect
			.element(page.getByRole("button", { name: "Add Holding" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Edit Account" }))
			.not.toBeInTheDocument();
		await expect
			.element(
				page.getByRole("button", { name: "Edit cash settlement balance" }),
			)
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Edit holding Bitcoin" }))
			.not.toBeInTheDocument();
		await expect
			.element(
				page.getByRole("button", { name: "Set manual price for Bitcoin" }),
			)
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Delete holding Bitcoin" }))
			.not.toBeInTheDocument();
		await expect
			.element(
				page
					.getByTestId("valuation-mode-toggle")
					.getByRole("button", { name: "Balance Only" }),
			)
			.toBeDisabled();
	});

	it("masks all balances, quantities, prices, cost basis, gains, and allocation tooltips under Hide Amounts", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url === "/api/budgets/b1/investments/inv-crypto") {
					return Response.json(buildWorkedExampleDetail());
				}
				if (url === MARKET_DATA_URL) return Response.json(marketDataSettings());
				if (url === BANK_SYNC_URL) return Response.json(bankSyncOverview());
				throw new Error(`Unexpected request ${url}`);
			}),
		);

		await renderWithRouter(
			<InvestmentAccountDetailView
				budgetId="b1"
				accountId="inv-crypto"
				readOnly={false}
			/>,
			{ hideAmounts: true },
		);

		// Hide Amounts locks amount mutation controls and masks every monetary & quantity figure
		await expect
			.element(page.getByRole("button", { name: "Add Holding" }))
			.not.toBeInTheDocument();
		await expect
			.element(
				page.getByRole("button", { name: "Edit cash settlement balance" }),
			)
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Delete holding Bitcoin" }))
			.not.toBeInTheDocument();

		await expect
			.element(page.getByTestId("investment-working-balance"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("investment-holdings-value"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("cash-settlement-value"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("investment-unrealized-gain"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("holding-qty-h-btc"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("holding-cost-h-btc"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("holding-price-h-btc"))
			.toMatchTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("holding-value-h-btc"))
			.toHaveTextContent(AMOUNT_MASK);
		await expect
			.element(page.getByTestId("holding-gain-h-btc"))
			.toHaveTextContent(AMOUNT_MASK);

		// Hovering the SVG donut slice directly activates the masked tooltip and center readout
		const segment = page.getByTestId("allocation-segment-crypto");
		await expect
			.element(segment)
			.toHaveAttribute("aria-label", `Cryptocurrency: ${AMOUNT_MASK}`);
		await segment.hover({ position: { x: 64, y: 10 } });
		await expect
			.element(page.getByTestId("allocation-tooltip"))
			.toHaveTextContent(`Cryptocurrency: ${AMOUNT_MASK}`);
		await expect
			.element(page.getByTestId("allocation-center-value"))
			.toHaveTextContent(AMOUNT_MASK);
	});
	it("shows an FX badge with the quote-currency price and applied rate on foreign-currency Holdings only", async () => {
		const btc = buildWorkedExampleDetail().holdings[0];
		stubDetailWith([btc, buildSapHolding()]);

		await renderWithRouter(
			<InvestmentAccountDetailView
				budgetId="b1"
				accountId="inv-crypto"
				readOnly={true}
			/>,
		);

		const price = page.getByTestId("holding-price-h-sap");
		await expect.element(price).toMatchTextContent("€100.00");
		await expect
			.element(page.getByTestId("holding-fx-h-sap"))
			.toHaveTextContent("FX 1 EUR = 1.1 USD");
		await expect
			.element(page.getByTestId("holding-fx-h-sap"))
			.toHaveAttribute("title", "EUR to USD rate for 2026-12-14");
		await expect
			.element(page.getByTestId("holding-value-h-sap"))
			.toHaveTextContent("$275.00");
		await expect
			.element(page.getByTestId("holding-fx-h-btc"))
			.not.toBeInTheDocument();
	});

	it("shows the FX badge on a foreign-currency Holding whose price is unavailable", async () => {
		stubDetailWith([
			buildSapHolding({
				pricingSource: "market",
				manualPrice: null,
				effectivePrice: null,
				priceUnavailable: true,
				marketValue: null,
				unrealizedGainLoss: null,
				unrealizedGainLossPercent: null,
			}),
		]);

		await renderWithRouter(
			<InvestmentAccountDetailView
				budgetId="b1"
				accountId="inv-crypto"
				readOnly={true}
			/>,
		);

		await expect
			.element(page.getByTestId("holding-price-h-sap"))
			.toMatchTextContent("Price unavailable");
		await expect
			.element(page.getByTestId("holding-fx-h-sap"))
			.toHaveTextContent("FX 1 EUR = 1.1 USD");
	});

	it("marks a stale FX rate on the badge", async () => {
		stubDetailWith([buildSapHolding({ fxRateStale: true })]);

		await renderWithRouter(
			<InvestmentAccountDetailView
				budgetId="b1"
				accountId="inv-crypto"
				readOnly={true}
			/>,
		);

		await expect
			.element(page.getByTestId("holding-fx-h-sap"))
			.toHaveTextContent("FX 1 EUR = 1.1 USD (stale)");
		await expect
			.element(page.getByTestId("holding-fx-h-sap"))
			.toHaveAttribute(
				"title",
				"EUR to USD rate for 2026-12-14; today's rate could not be fetched",
			);
	});

	it("masks the quoted price, converted value, and FX badge rate under Hide Amounts", async () => {
		stubDetailWith([buildSapHolding()]);

		await renderWithRouter(
			<InvestmentAccountDetailView
				budgetId="b1"
				accountId="inv-crypto"
				readOnly={true}
			/>,
			{ hideAmounts: true },
		);

		const badge = page.getByTestId("holding-fx-h-sap");
		await expect
			.element(badge)
			.toHaveTextContent(`FX 1 EUR = ${AMOUNT_MASK} USD`);
		await expect
			.element(page.getByTestId("holding-price-h-sap"))
			.not.toMatchTextContent("100");
		await expect
			.element(page.getByTestId("holding-price-h-sap"))
			.not.toMatchTextContent("1.1");
		await expect
			.element(page.getByTestId("holding-value-h-sap"))
			.toHaveTextContent(AMOUNT_MASK);
	});

	it.each([
		["Investments summary", false],
		["Investments summary", true],
		["account detail", false],
		["account detail", true],
	])(
		"offers Refresh Prices in the %s, except to a Viewer (read-only: %s)",
		async (view, readOnly) => {
			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string) => {
					if (url === MARKET_DATA_URL)
						return Response.json(
							marketDataSettings(readOnly ? "viewer" : "editor", {
								refresh: {
									lastRefreshedAt: "2026-06-15T12:00:00.000Z",
									retryAfterSeconds: 0,
								},
							}),
						);
					if (url === BANK_SYNC_URL) return Response.json(bankSyncOverview());
					if (url === "/api/budgets/b1/investments")
						return Response.json(buildPortfolio());
					if (url === "/api/budgets/b1/investments/inv-crypto")
						return Response.json(buildWorkedExampleDetail());
					throw new Error(`Unexpected request ${url}`);
				}),
			);
			await renderWithRouter(
				view === "account detail" ? (
					<InvestmentAccountDetailView
						budgetId="b1"
						accountId="inv-crypto"
						readOnly={readOnly}
					/>
				) : (
					<InvestmentsPortfolio
						budgetId="b1"
						currency="USD"
						readOnly={readOnly}
					/>
				),
			);

			await expect
				.element(page.getByText(/Prices last updated Jun 15, 2026/))
				.toBeVisible();
			const button = page.getByRole("button", { name: "Refresh Prices" });
			if (readOnly) await expect.element(button).not.toBeInTheDocument();
			else await expect.element(button).toBeEnabled();
		},
	);

	describe("linked to a Bank Connection", () => {
		const SYNC_URL = `${BANK_SYNC_URL}/connections/connection-1/links/link-1/sync`;
		const panel = () => page.getByTestId("linked-bank-connection");
		const syncNow = () => page.getByRole("button", { name: "Sync Now" });
		const synced = () => ({
			...buildWorkedExampleDetail().holdings[0],
			externalHoldingId: "inv_1:sec_btc",
		});

		/** The account's detail and its link; Sync Now answers `respond`. */
		function stubLinked({
			role = "owner",
			connection = {},
			linkedAccountId = "inv-crypto",
			afterSync = [synced()],
			respond,
		}: {
			role?: BudgetRole;
			connection?: Partial<BankConnectionDto>;
			linkedAccountId?: string;
			/** The Holdings once a Sync Now has run. */
			afterSync?: HoldingDto[];
			respond?: () => Response;
		} = {}) {
			let holdings = [synced(), buildSapHolding()];
			const linked = makeConnection({
				provider: "plaid",
				displayName: "Plaid (Vanguard)",
				...connection,
			});
			const fetch = vi.fn(async (url: string, init?: RequestInit) => {
				if (url === "/api/budgets/b1/investments/inv-crypto") {
					return Response.json(buildWorkedExampleDetail({ holdings }));
				}
				if (url === MARKET_DATA_URL) return Response.json(marketDataSettings());
				if (url === BANK_SYNC_URL) {
					return Response.json(
						bankSyncOverview(role, {
							connections: [linked],
							links: [
								makeLink({
									accountId: linkedAccountId,
									accountType: "inv_crypto",
									syncMode: "balance_only",
								}),
							],
						}),
					);
				}
				if (url === SYNC_URL && init?.method === "POST") {
					if (respond) return respond();
					// The sync is over before the page asks again.
					holdings = afterSync;
					return Response.json(
						{ started: true, connection: { ...linked, syncing: true } },
						{ status: 202 },
					);
				}
				throw new Error(`Unexpected request ${url}`);
			});
			vi.stubGlobal("fetch", fetch);
			return () => fetch.mock.calls.filter(([url]) => url === SYNC_URL).length;
		}

		const renderDetail = (
			readOnly = false,
			options?: { hideAmounts?: boolean },
		) =>
			renderWithRouter(
				<InvestmentAccountDetailView
					budgetId="b1"
					accountId="inv-crypto"
					readOnly={readOnly}
				/>,
				options,
			);

		it("shows the connection's status, marks synced Holdings only, and shows what Sync Now brings in", async () => {
			const syncs = stubLinked({
				role: "editor",
				afterSync: [{ ...synced(), quantity: "0.5" }],
			});
			await renderDetail();

			await expect.element(panel()).toMatchTextContent("Plaid (Vanguard)");
			await expect.element(panel()).toMatchTextContent("Connected");
			await expect
				.element(panel())
				.toMatchTextContent(/Last synced Dec 1, 2025/);
			await expect
				.element(page.getByTestId("holding-synced-h-btc"))
				.toHaveTextContent("Synced");
			await expect
				.element(page.getByTestId("holding-synced-h-sap"))
				.not.toBeInTheDocument();

			await syncNow().click();
			await expect
				.element(page.getByTestId("holding-qty-h-btc"))
				.toHaveTextContent("0.5");
			expect(syncs()).toBe(1);
		});

		it("waits out the Sync Now cooldown", async () => {
			stubLinked({
				respond: () =>
					Response.json(
						{
							error: "Sync Now is available again in 4 minutes.",
							retryAfterSeconds: 240,
						},
						{ status: 429, headers: { "Retry-After": "240" } },
					),
			});
			await renderDetail();
			await syncNow().click();

			await expect
				.element(panel())
				.toMatchTextContent("Sync Now is available again in 4 minutes.");
			await expect.element(syncNow()).toBeDisabled();
		});

		it("explains a connection that needs Reconnect and Holdings that were not synced", async () => {
			stubLinked({
				connection: {
					status: "reconnect_required",
					lastError: "Your bank login needs attention.",
					providerErrors: [
						{
							code: "holding_not_supported",
							message: "Short TSLA was not synced.",
							externalAccountId: "ACT-1",
						},
						{
							code: "other",
							message: "About another account.",
							externalAccountId: "ACT-2",
						},
					],
				},
			});
			await renderDetail();

			await expect
				.element(panel())
				.toMatchTextContent("Your bank login needs attention.");
			await expect
				.element(panel())
				.toMatchTextContent("Short TSLA was not synced.");
			await expect
				.element(panel())
				.not.toMatchTextContent("About another account.");
			await expect
				.element(page.getByRole("link", { name: "Manage Bank Sync" }))
				.toHaveAttribute("href", "/budgets/b1/settings/bank-sync");
		});

		it("lets a Viewer see the status but not sync", async () => {
			stubLinked({ role: "viewer" });
			await renderDetail(true);

			await expect.element(panel()).toMatchTextContent("Connected");
			await expect
				.element(page.getByTestId("holding-synced-h-btc"))
				.toBeVisible();
			await expect.element(syncNow()).not.toBeInTheDocument();
		});

		it("masks synced quantities and values under Hide Amounts", async () => {
			stubLinked();
			await renderDetail(false, { hideAmounts: true });

			await expect.element(panel()).toMatchTextContent("Connected");
			await expect.element(panel()).not.toMatchTextContent("$");
			for (const cell of ["qty", "cost", "value"]) {
				await expect
					.element(page.getByTestId(`holding-${cell}-h-btc`))
					.toHaveTextContent(AMOUNT_MASK);
			}
			await expect
				.element(page.getByTestId("investment-working-balance"))
				.toHaveTextContent(AMOUNT_MASK);
		});

		it("shows nothing about Bank Sync on an account that is not linked", async () => {
			stubLinked({ linkedAccountId: "another-account" });
			await renderDetail();

			await expect.element(page.getByTestId("holding-row-h-btc")).toBeVisible();
			await expect.element(panel()).not.toBeInTheDocument();
			await expect
				.element(page.getByTestId("holding-synced-h-btc"))
				.not.toBeInTheDocument();
		});
	});
});
