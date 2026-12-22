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
import {
	INSTANCE_FRANKFURTER,
	MARKET_DATA_URL,
	marketDataSettings,
} from "../market-data-fixtures";

const url = MARKET_DATA_URL;
const INSTANCE = INSTANCE_FRANKFURTER;

function settings(
	customBaseUrl: string | null,
	canConfigure: boolean,
): MarketDataSettingsDto {
	return marketDataSettings(canConfigure ? "owner" : "editor", {
		frankfurter: {
			customBaseUrl,
			instanceBaseUrl: INSTANCE,
			effectiveBaseUrl: customBaseUrl ?? INSTANCE,
		},
	});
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

	describe("provider API keys", () => {
		/** Saves, toggles and removes Tiingo's key as the API does. */
		function stubProviderApi(initial: MarketDataSettingsDto) {
			let current = initial;
			const requests: Array<{ url: string; method: string; body: unknown }> =
				[];
			vi.stubGlobal(
				"fetch",
				vi.fn(async (input: string, init?: RequestInit) => {
					const method = init?.method ?? "GET";
					if (input === url && method === "GET") return Response.json(current);
					if (input !== `${url}/providers/tiingo`) {
						throw new Error(`Unexpected request ${method} ${input}`);
					}
					const body = init?.body ? JSON.parse(String(init.body)) : undefined;
					requests.push({ url: input, method, body });
					current = {
						...current,
						providers: current.providers.map((provider) =>
							provider.provider !== "tiingo"
								? provider
								: {
										...provider,
										configured: method === "PUT",
										enabled:
											method === "PUT" &&
											(body.enabled ??
												(provider.configured ? provider.enabled : true)),
									},
						),
					};
					return Response.json(current);
				}),
			);
			return requests;
		}

		const tiingo = () => page.getByTestId("market-data-provider-tiingo");

		it("lets the Owner save, turn off, replace and remove a key without ever showing it", async () => {
			const requests = stubProviderApi(marketDataSettings("owner"));
			await renderPage();

			await expect.element(tiingo()).toMatchTextContent("Not configured");
			const input = page.getByLabelText("Tiingo API key");
			await expect.element(input).toHaveAttribute("type", "password");
			await input.fill("my-key");
			await tiingo().getByRole("button", { name: "Save key" }).click();

			await expect.element(tiingo()).toMatchTextContent("Enabled");
			await expect
				.element(page.getByLabelText("New Tiingo API key"))
				.toHaveValue("");

			await tiingo().getByRole("button", { name: "Disable Tiingo" }).click();
			await expect.element(tiingo()).toMatchTextContent("Disabled");

			await page.getByLabelText("New Tiingo API key").fill("next-key");
			await tiingo().getByRole("button", { name: "Replace key" }).click();
			await vi.waitFor(() => expect(requests).toHaveLength(3));

			await tiingo().getByRole("button", { name: "Remove Tiingo key" }).click();
			await expect.element(tiingo()).toMatchTextContent("Not configured");
			expect(requests.map(({ method, body }) => [method, body])).toEqual([
				["PUT", { apiKey: "my-key" }],
				["PUT", { enabled: false }],
				["PUT", { apiKey: "next-key" }],
				["DELETE", undefined],
			]);
		});

		it.each(["editor", "viewer"] as const)(
			"shows a %s each provider's status, last refresh and error only",
			async (role) => {
				const initial = marketDataSettings(role);
				stubProviderApi({
					...initial,
					providers: initial.providers.map((provider) =>
						provider.provider === "tiingo"
							? {
									...provider,
									configured: true,
									enabled: true,
									lastRefreshAt: "2026-06-14T12:00:00.000Z",
									lastError: "Tiingo rejected the API key.",
								}
							: provider,
					),
				});
				await renderPage();

				await expect.element(tiingo()).toMatchTextContent("Enabled");
				await expect
					.element(tiingo())
					.toMatchTextContent(/Last refreshed Jun 14, 2026/);
				await expect
					.element(tiingo())
					.toMatchTextContent("Tiingo rejected the API key.");
				await expect
					.element(page.getByTestId("market-data-provider-coingecko_demo"))
					.toMatchTextContent("Not configured");
				await expect
					.element(tiingo().getByRole("button"))
					.not.toBeInTheDocument();
				await expect
					.element(page.getByLabelText(/API key/))
					.not.toBeInTheDocument();
			},
		);

		it("keeps saved keys visible, and lets the Owner turn off or remove them, without an encryption key", async () => {
			const initial = marketDataSettings("owner", {
				vault: {
					enabled: false,
					reason: "missing_key",
					message: "Set OPENBUDGET_ENCRYPTION_KEY_FILE.",
				},
			});
			stubProviderApi({
				...initial,
				providers: initial.providers.map((provider) =>
					provider.provider === "tiingo"
						? {
								...provider,
								configured: true,
								enabled: true,
								lastError: "The server's encryption key is not set up.",
							}
						: provider,
				),
			});
			await renderPage();

			await expect
				.element(
					page.getByRole("heading", { name: "Market prices are not set up" }),
				)
				.toBeVisible();
			await expect
				.element(tiingo())
				.toMatchTextContent("The server's encryption key is not set up.");
			await expect
				.element(page.getByLabelText(/API key/))
				.not.toBeInTheDocument();
			await expect
				.element(page.getByTestId("market-data-provider-twelve_data"))
				.not.toBeInTheDocument();

			await tiingo().getByRole("button", { name: "Disable Tiingo" }).click();
			await expect.element(tiingo()).toMatchTextContent("Disabled");
			await tiingo().getByRole("button", { name: "Remove Tiingo key" }).click();
			await expect.element(tiingo()).not.toBeInTheDocument();
		});

		it("shows the setup notice without an encryption key, keeping Frankfurter usable", async () => {
			stubApi(
				marketDataSettings("owner", {
					vault: {
						enabled: false,
						reason: "missing_key",
						message:
							"Set OPENBUDGET_ENCRYPTION_KEY_FILE to a file holding a 32-byte key to save Market Data API keys.",
					},
				}),
			);
			await renderPage();

			await expect
				.element(
					page.getByRole("heading", { name: "Market prices are not set up" }),
				)
				.toBeVisible();
			await expect.element(tiingo()).not.toBeInTheDocument();

			await page
				.getByLabelText("Custom Frankfurter base URL")
				.fill("https://fx.example.com");
			await page.getByRole("button", { name: "Save" }).click();
			await expect
				.element(page.getByTestId("frankfurter-effective-url"))
				.toHaveTextContent("https://fx.example.com");
		});
	});
});
