import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { RefreshPrices } from "@/components/investments/refresh-prices";
import type { RefreshPricesResult } from "@/lib/contracts/market-data";
import { queryKeys } from "@/lib/contracts/query-keys";
import { HideAmountsProvider } from "@/lib/hide-amounts";
import { MARKET_DATA_URL, marketDataSettings } from "../market-data-fixtures";

const button = () => page.getByRole("button", { name: "Refresh Prices" });
const panel = () => page.getByTestId("refresh-prices");

const REFRESHED: RefreshPricesResult = {
	started: true,
	fetchedCount: 2,
	unpricedSymbols: [],
	providerErrors: [],
};

/** Settings answer with `refresh`; a POST answers `respond` and starts the cooldown. */
function stubApi(
	respond: () => Response,
	refresh = {
		lastRefreshedAt: null as string | null,
		retryAfterSeconds: 0,
	},
) {
	let current = refresh;
	const fetch = vi.fn(async (url: string, init?: RequestInit) => {
		if (url === MARKET_DATA_URL) {
			return Response.json(marketDataSettings("owner", { refresh: current }));
		}
		if (url === `${MARKET_DATA_URL}/refresh` && init?.method === "POST") {
			const response = respond();
			current = {
				lastRefreshedAt: response.ok
					? "2026-06-15T12:00:00.000Z"
					: current.lastRefreshedAt,
				retryAfterSeconds: 300,
			};
			return response;
		}
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", fetch);
	return () =>
		fetch.mock.calls.filter(([, init]) => init?.method === "POST").length;
}

async function renderPanel({
	readOnly = false,
	hideAmounts = false,
}: {
	readOnly?: boolean;
	hideAmounts?: boolean;
} = {}) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<RefreshPrices budgetId="b1" readOnly={readOnly} />
			</HideAmountsProvider>
		</QueryClientProvider>,
	);
	return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("Refresh Prices", () => {
	it("refreshes prices, shows when they were updated, and waits out the cooldown", async () => {
		const posts = stubApi(() => Response.json(REFRESHED));
		const client = await renderPanel();
		client.setQueryData(queryKeys.investmentPortfolio("b1"), {});

		await expect.element(panel()).toMatchTextContent("Prices not updated yet");
		await button().click();

		await expect
			.element(panel())
			.toMatchTextContent(/Prices last updated Jun 15, 2026/);
		await expect
			.element(page.getByRole("status"))
			.toHaveTextContent("Prices are up to date.");
		await expect.element(button()).toBeDisabled();
		await expect
			.element(panel())
			.toMatchTextContent("Available again in 5 minutes");
		expect(posts()).toBe(1);
		// Balances valued from Holdings are fetched again.
		expect(
			client.getQueryState(queryKeys.investmentPortfolio("b1"))?.isInvalidated,
		).toBe(true);
	});

	it("blocks the button for as long as a 429 asks", async () => {
		stubApi(() =>
			Response.json(
				{
					error: "Refresh Prices is available again in 2 minutes.",
					retryAfterSeconds: 120,
				},
				{ status: 429, headers: { "Retry-After": "120" } },
			),
		);
		await renderPanel();
		await button().click();
		await expect.element(button()).toBeDisabled();
		await expect.element(panel()).toMatchTextContent(/Available again in/);
	});

	it("comes back once the cooldown ends", async () => {
		stubApi(() => Response.json(REFRESHED), {
			lastRefreshedAt: "2026-06-15T12:00:00.000Z",
			retryAfterSeconds: 1,
		});
		await renderPanel();
		await expect.element(button()).toBeDisabled();
		await expect.element(button(), { timeout: 4_000 }).toBeEnabled();
	});

	it("explains provider failures and symbols without a price", async () => {
		stubApi(() =>
			Response.json({
				...REFRESHED,
				unpricedSymbols: ["NOPE"],
				providerErrors: [
					{ provider: "tiingo", message: "Tiingo could not be reached." },
				],
			}),
		);
		await renderPanel();
		await button().click();
		await expect
			.element(page.getByRole("status"))
			.toHaveTextContent(
				"Tiingo could not be reached. No price found for NOPE.",
			);
	});

	it("shows a Viewer only when prices were updated", async () => {
		stubApi(() => Response.json(REFRESHED), {
			lastRefreshedAt: "2026-06-15T12:00:00.000Z",
			retryAfterSeconds: 200,
		});
		await renderPanel({ readOnly: true });
		await expect
			.element(panel())
			.toMatchTextContent(/Prices last updated Jun 15, 2026/);
		await expect.element(button()).not.toBeInTheDocument();
		await expect.element(panel()).not.toMatchTextContent("Available again");
	});

	it("stays usable under Hide Amounts, since it shows no amounts", async () => {
		const posts = stubApi(() => Response.json(REFRESHED));
		await renderPanel({ hideAmounts: true });
		await button().click();
		await expect
			.element(page.getByRole("status"))
			.toHaveTextContent("Prices are up to date.");
		expect(posts()).toBe(1);
		await expect.element(panel()).not.toMatchTextContent("$");
	});
});
