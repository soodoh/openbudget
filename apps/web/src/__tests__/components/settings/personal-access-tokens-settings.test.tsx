import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { PersonalAccessTokensSettings } from "@/components/settings/personal-access-tokens-settings";
import type { BudgetSummary } from "@/lib/contracts/budget";
import type {
	CreatedPersonalAccessToken,
	PersonalAccessTokenSummary,
} from "@/lib/contracts/personal-access-tokens";

const tokensUrl = "/api/settings/personal-access-tokens";
const SECRET = "ob_pat_Zx9QsecretSecretSecretSecretSecretSecret12";

const budgets = [
	{ id: "budget-home", name: "Household", currency: "USD", role: "owner" },
	{ id: "budget-biz", name: "Side Business", currency: "USD", role: "viewer" },
] as BudgetSummary[];

function makeToken(
	overrides: Partial<PersonalAccessTokenSummary> = {},
): PersonalAccessTokenSummary {
	return {
		id: "token-1",
		name: "Shortcuts",
		tokenPrefix: "ob_pat_ab12C",
		capability: "read",
		scopeMode: "all_budgets",
		budgets: [],
		expiresAt: null,
		lastUsedAt: null,
		createdAt: "2026-11-01T00:00:00.000Z",
		...overrides,
	};
}

/** Answers the page's requests from an in-memory token list. */
function stubTokensApi(initial: PersonalAccessTokenSummary[]) {
	let tokens = initial;
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (method === "GET" && url === "/api/budgets")
				return Response.json(budgets);
			if (method === "GET" && url === tokensUrl) return Response.json(tokens);
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			mutations(method, url, body);
			if (method === "POST" && url === tokensUrl) {
				const token = makeToken({
					id: "token-new",
					name: body.name,
					tokenPrefix: SECRET.slice(0, 12),
					capability: body.capability,
					scopeMode: body.scopeMode,
					budgets: budgets
						.filter(({ id }) => body.budgetIds.includes(id))
						.map(({ id, name }) => ({ id, name })),
					expiresAt: "2027-03-01T00:00:00.000Z",
				});
				tokens = [token, ...tokens];
				return Response.json(
					{ token, secret: SECRET } satisfies CreatedPersonalAccessToken,
					{ status: 201 },
				);
			}
			const revoked = url.match(/personal-access-tokens\/(.+)$/)?.[1];
			if (method === "DELETE" && revoked) {
				tokens = tokens.filter(({ id }) => id !== revoked);
				return Response.json({ ok: true });
			}
			return Response.json({ error: "Unexpected request" }, { status: 500 });
		}),
	);
	return { mutations };
}

async function renderSettings() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<PersonalAccessTokensSettings />
		</QueryClientProvider>,
	);
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it("lists each active token's name, prefix, capability, scope, last use, and expiry", async () => {
	stubTokensApi([
		makeToken({
			id: "token-1",
			name: "Shortcuts",
			tokenPrefix: "ob_pat_ab12C",
			capability: "read",
			scopeMode: "all_budgets",
			lastUsedAt: null,
			expiresAt: null,
		}),
		makeToken({
			id: "token-2",
			name: "Receipt importer",
			tokenPrefix: "ob_pat_Qr7zT",
			capability: "read_write",
			scopeMode: "selected_budgets",
			budgets: [
				{ id: "budget-home", name: "Household" },
				{ id: "budget-biz", name: "Side Business" },
			],
			lastUsedAt: "2026-12-05T15:00:00.000Z",
			expiresAt: "2027-01-15T00:00:00.000Z",
		}),
	]);
	await renderSettings();

	const shortcuts = page.getByRole("row", { name: /Shortcuts/ });
	await expect.element(shortcuts).toMatchTextContent("ob_pat_ab12C…");
	await expect.element(shortcuts).toMatchTextContent("Read only");
	await expect.element(shortcuts).toMatchTextContent("All my budgets");
	await expect
		.element(shortcuts.getByRole("cell").nth(4))
		.toHaveTextContent("Never");
	await expect
		.element(shortcuts.getByRole("cell").nth(5))
		.toHaveTextContent("Never");

	const importer = page.getByRole("row", { name: /Receipt importer/ });
	await expect.element(importer).toMatchTextContent("ob_pat_Qr7zT…");
	await expect.element(importer).toMatchTextContent("Read & Write");
	await expect.element(importer).toMatchTextContent("Household, Side Business");
	await expect
		.element(importer.getByRole("cell").nth(4))
		.toHaveTextContent("Dec 5, 2026");
	await expect
		.element(importer.getByRole("cell").nth(5))
		.toHaveTextContent("Jan 15, 2027");
});

it("creates a token for selected Budgets and shows its secret exactly once with a copy button", async () => {
	const { mutations } = stubTokensApi([]);
	const writeText = vi
		.spyOn(navigator.clipboard, "writeText")
		.mockResolvedValue(undefined);
	await renderSettings();
	await expect
		.element(page.getByText("No active Personal Access Tokens."))
		.toBeVisible();

	await page.getByRole("button", { name: "Create token" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Name").fill("Receipt importer");
	await dialog.getByRole("radio", { name: "Read & Write" }).click();
	await dialog.getByRole("radio", { name: "Specific budgets" }).click();
	await dialog.getByRole("checkbox", { name: "Side Business" }).click();
	await dialog.getByRole("radio", { name: "90 days" }).click();
	await dialog.getByRole("button", { name: "Create token" }).click();

	await expect
		.poll(() => mutations)
		.toHaveBeenCalledWith("POST", tokensUrl, {
			name: "Receipt importer",
			capability: "read_write",
			scopeMode: "selected_budgets",
			budgetIds: ["budget-biz"],
			expiry: "90d",
		});
	await expect.element(dialog.getByLabelText("Token")).toHaveValue(SECRET);
	await expect
		.element(dialog)
		.toMatchTextContent("You won't be able to see it again");
	await dialog.getByRole("button", { name: "Copy token" }).click();
	await expect.poll(() => writeText).toHaveBeenCalledWith(SECRET);
	await expect
		.element(dialog.getByRole("button", { name: "Copied" }))
		.toBeVisible();

	await dialog.getByRole("button", { name: "Done" }).click();
	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	await expect
		.element(page.getByRole("row", { name: /Receipt importer/ }))
		.toMatchTextContent("Side Business");
	expect(document.body.textContent).not.toContain(SECRET);

	// Reopening the modal starts a fresh form, never the old secret.
	await page.getByRole("button", { name: "Create token" }).click();
	await expect
		.element(page.getByRole("dialog").getByLabelText("Name"))
		.toHaveValue("");
	expect(document.body.innerHTML).not.toContain(SECRET);
});

it("needs a name and, for specific budgets, at least one Budget before creating", async () => {
	const { mutations } = stubTokensApi([]);
	await renderSettings();
	await page.getByRole("button", { name: "Create token" }).click();
	const dialog = page.getByRole("dialog");
	const submit = dialog.getByRole("button", { name: "Create token" });

	await expect.element(submit).toBeDisabled();
	await dialog.getByLabelText("Name").fill("Script");
	await expect.element(submit).toBeEnabled();
	await dialog.getByRole("radio", { name: "Specific budgets" }).click();
	await expect.element(submit).toBeDisabled();
	await dialog.getByRole("checkbox", { name: "Household" }).click();
	await expect.element(submit).toBeEnabled();
	expect(mutations).not.toHaveBeenCalled();
});

it("revokes a token in one click", async () => {
	const { mutations } = stubTokensApi([
		makeToken({ id: "token-1", name: "Shortcuts" }),
		makeToken({ id: "token-2", name: "Importer" }),
	]);
	await renderSettings();

	await page.getByRole("button", { name: "Revoke Shortcuts" }).click();

	await expect
		.poll(() => mutations)
		.toHaveBeenCalledWith("DELETE", `${tokensUrl}/token-1`, undefined);
	await expect
		.element(page.getByRole("row", { name: /Shortcuts/ }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("row", { name: /Importer/ }))
		.toBeVisible();
});

it("links to the interactive API docs and the OpenAPI document", async () => {
	stubTokensApi([]);
	await renderSettings();

	await expect
		.element(page.getByRole("link", { name: "API docs" }))
		.toHaveAttribute("href", "/api/v1/docs");
	await expect
		.element(page.getByRole("link", { name: "OpenAPI 3.1 document" }))
		.toHaveAttribute("href", "/api/v1/openapi.json");
});
