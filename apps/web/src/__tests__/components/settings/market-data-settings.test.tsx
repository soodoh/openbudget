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
import { MarketDataSettings } from "@/components/settings/market-data-settings";
import type { MarketDataSettings as MarketDataSettingsDto } from "@/lib/contracts/market-data";
import { queryKeys } from "@/lib/contracts/query-keys";

const url = "/api/budgets/b1/market-data";
const INSTANCE = "https://api.frankfurter.dev";

function settings(
	customBaseUrl: string | null,
	canConfigure: boolean,
): MarketDataSettingsDto {
	return {
		frankfurter: {
			customBaseUrl,
			instanceBaseUrl: INSTANCE,
			effectiveBaseUrl: customBaseUrl ?? INSTANCE,
		},
		permissions: { canConfigure },
	};
}

/** A fake Market Data API: PUT saves unless `refuse` names the URL. */
function stubApi(
	initial: MarketDataSettingsDto,
	refuse: Record<string, { status: number; error: string }> = {},
) {
	let current = initial;
	const fetch = vi.fn(async (input: string, init?: RequestInit) => {
		if (input !== url) throw new Error(`Unexpected request ${input}`);
		if ((init?.method ?? "GET") === "GET") return Response.json(current);
		const { baseUrl } = JSON.parse(String(init?.body)) as {
			baseUrl: string | null;
		};
		const refusal = baseUrl ? refuse[baseUrl] : undefined;
		if (refusal) {
			return Response.json(
				{ error: refusal.error },
				{ status: refusal.status },
			);
		}
		current = settings(baseUrl, current.permissions.canConfigure);
		return Response.json(current);
	});
	vi.stubGlobal("fetch", fetch);
	return fetch;
}

async function renderPage() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute();
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/settings/market-data",
				component: () => (
					<QueryClientProvider client={client}>
						<MarketDataSettings budgetId="b1" />
					</QueryClientProvider>
				),
			}),
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/settings",
			}),
		]),
		history: createMemoryHistory({
			initialEntries: ["/budgets/b1/settings/market-data"],
		}),
	});
	await render(<RouterProvider router={router} />);
	return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("Settings > Market Data", () => {
	it("lets the Owner point the budget at a custom Frankfurter server and reset it", async () => {
		const fetch = stubApi(settings(null, true));
		await renderPage();

		await expect
			.element(page.getByRole("heading", { name: "FX Rates (Frankfurter)" }))
			.toBeVisible();
		await expect
			.element(page.getByTestId("frankfurter-effective-url"))
			.toHaveTextContent(INSTANCE);

		await page
			.getByLabelText("Custom Frankfurter base URL")
			.fill("https://fx.example.com");
		await page.getByRole("button", { name: "Save" }).click();

		await expect
			.element(page.getByTestId("frankfurter-effective-url"))
			.toHaveTextContent("https://fx.example.com");
		expect(fetch).toHaveBeenCalledWith(
			url,
			expect.objectContaining({
				method: "PUT",
				body: JSON.stringify({ baseUrl: "https://fx.example.com" }),
			}),
		);

		await page.getByRole("button", { name: "Reset to default" }).click();
		await expect
			.element(page.getByTestId("frankfurter-effective-url"))
			.toHaveTextContent(INSTANCE);
		expect(fetch).toHaveBeenLastCalledWith(
			url,
			expect.objectContaining({
				method: "PUT",
				body: JSON.stringify({ baseUrl: null }),
			}),
		);
	});

	it("refreshes every balance valued with FX rates after saving or resetting the server", async () => {
		stubApi(settings(null, true));
		const client = await renderPage();
		const valued = [
			queryKeys.accounts("b1"),
			queryKeys.investments("b1"),
			queryKeys.dashboards("b1"),
			queryKeys.reports("b1"),
		];
		const cacheValuations = () => {
			for (const key of valued) client.setQueryData(key, {});
		};
		const expectAllInvalidated = () =>
			vi.waitFor(() => {
				for (const key of valued)
					expect(client.getQueryState(key)?.isInvalidated).toBe(true);
			});

		cacheValuations();
		await page
			.getByLabelText("Custom Frankfurter base URL")
			.fill("https://fx.example.com");
		await page.getByRole("button", { name: "Save" }).click();
		await expectAllInvalidated();

		cacheValuations();
		await page.getByRole("button", { name: "Reset to default" }).click();
		await expectAllInvalidated();
	});

	it("shows why a private-network server was refused", async () => {
		stubApi(settings(null, true), {
			"https://fx.lan": {
				status: 422,
				error:
					"The server fx.lan is on a private or reserved network and cannot be used",
			},
		});
		await renderPage();

		await page
			.getByLabelText("Custom Frankfurter base URL")
			.fill("https://fx.lan");
		await page.getByRole("button", { name: "Save" }).click();

		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent(
				"The server fx.lan is on a private or reserved network and cannot be used",
			);
		await expect
			.element(page.getByTestId("frankfurter-effective-url"))
			.toHaveTextContent(INSTANCE);
	});

	it("is read-only for Editors and Viewers", async () => {
		stubApi(settings("https://fx.example.com", false));
		await renderPage();

		await expect
			.element(page.getByTestId("frankfurter-effective-url"))
			.toHaveTextContent("https://fx.example.com");
		await expect
			.element(
				page.getByText(
					"Only the budget Owner can change Market Data settings.",
				),
			)
			.toBeVisible();
		await expect
			.element(page.getByLabelText("Custom Frankfurter base URL"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Save" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Reset to default" }))
			.not.toBeInTheDocument();
	});
});
