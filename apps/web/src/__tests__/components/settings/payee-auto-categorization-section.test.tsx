import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { PayeeAutoCategorizationSection } from "@/components/settings/payee-auto-categorization-section";
import type { GridData, GridGroup } from "@/lib/contracts/budget";
import type { PayeeListItem } from "@/lib/contracts/ledger";

const budgetId = "budget-1";
const payeeUrl = `/api/budgets/${budgetId}/payees/p-costco`;

const plan = {
	target: null,
	targetProgress: null,
	targetSnoozed: false,
	scheduledOutflow: 0,
	scheduledCount: 0,
	funded: 0,
	needed: 0,
	status: "none",
} as const;
const category = (id: string, name: string) => ({
	id,
	name,
	sortOrder: 0,
	isHidden: false,
	assigned: 0,
	activity: 0,
	available: 0,
	rollover: 0,
	notes: null,
	linkedAccountId: null,
	cashOverspent: 0,
	creditOverspent: 0,
	plan,
});
const groups: GridGroup[] = [
	{
		id: "grp-everyday",
		name: "Everyday",
		kind: "expense",
		sortOrder: 0,
		isHidden: false,
		assigned: 0,
		activity: 0,
		available: 0,
		categories: [
			category("cat-groceries", "Groceries"),
			category("cat-household", "Household"),
		],
	},
];

function costco(overrides: Partial<PayeeListItem> = {}): PayeeListItem {
	return {
		id: "p-costco",
		budgetId,
		name: "Costco",
		autoCategoryId: "cat-groceries",
		autoCategoryMode: "auto_learn",
		isHidden: false,
		isSystem: false,
		references: {
			transactions: 3,
			splits: 0,
			scheduledTransactions: 0,
			scheduledSplits: 0,
			transactionRules: 0,
			total: 3,
		},
		...overrides,
	};
}

function stubApi(patch: (body: unknown) => Response) {
	const patches = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (method === "GET" && url.startsWith(`/api/budgets/${budgetId}/grid`))
				return Response.json({ groups } as Partial<GridData>);
			if (method === "PATCH" && url === payeeUrl) {
				const body = JSON.parse(String(init?.body));
				patches(body);
				return patch(body);
			}
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return { patches };
}

async function renderSection(payee: PayeeListItem, readOnly: boolean) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<PayeeAutoCategorizationSection payee={payee} readOnly={readOnly} />
		</QueryClientProvider>,
	);
}

afterEach(() => vi.unstubAllGlobals());

it.each(["owner", "editor"] as const)(
	"lets an %s switch a payee to Always use a category, then Off",
	async () => {
		const { patches } = stubApi((body) =>
			Response.json({ ...costco(), ...(body as object) }),
		);
		await renderSection(costco(), false);

		const section = page.getByRole("region", { name: "Auto-Categorization" });
		await expect
			.element(section.getByRole("radio", { name: /Auto-learn \(2 of 3\)/ }))
			.toBeChecked();
		await expect.element(section).toMatchTextContent("Groceries");
		const save = section.getByRole("button", { name: "Save" });
		await expect.element(save).toBeDisabled();

		await section.getByRole("radio", { name: /Always use/ }).click();
		await section.getByLabelText("Category to always use").click();
		await page.getByRole("option", { name: "Household" }).click();
		await save.click();
		await expect.poll(() => patches.mock.calls.length).toBe(1);
		expect(patches).toHaveBeenLastCalledWith({
			autoCategoryMode: "always",
			autoCategoryId: "cat-household",
		});

		await section.getByRole("radio", { name: "Off" }).click();
		await save.click();
		await expect.poll(() => patches.mock.calls.length).toBe(2);
		expect(patches).toHaveBeenLastCalledWith({ autoCategoryMode: "off" });
	},
);

it("cannot save Always without a category and explains a rejected save", async () => {
	const { patches } = stubApi(() =>
		Response.json({ error: "Category not found" }, { status: 404 }),
	);
	await renderSection(costco({ autoCategoryId: null }), false);

	const section = page.getByRole("region", { name: "Auto-Categorization" });
	await expect.element(section).toMatchTextContent("Nothing learned yet");
	await section.getByRole("radio", { name: /Always use/ }).click();
	const save = section.getByRole("button", { name: "Save" });
	await expect.element(save).toBeDisabled();

	await section.getByLabelText("Category to always use").click();
	await page.getByRole("option", { name: "Groceries" }).click();
	await save.click();
	await expect
		.element(section.getByRole("alert"))
		.toHaveTextContent("Category not found");
	expect(patches).toHaveBeenCalledTimes(1);
});

it.each([
	[costco({ autoCategoryMode: "always" }), "Always use Groceries"],
	[costco(), "Auto-learn (2 of 3)"],
	[costco({ autoCategoryMode: "off" }), "Off"],
])("shows Viewers the mode read-only: %#", async (payee, text) => {
	const { patches } = stubApi(() => Response.json({}));
	await renderSection(payee, true);

	const section = page.getByRole("region", { name: "Auto-Categorization" });
	await expect.element(section).toMatchTextContent(text);
	await expect.element(section.getByRole("radio")).not.toBeInTheDocument();
	await expect.element(section.getByRole("button")).not.toBeInTheDocument();
	expect(patches).not.toHaveBeenCalled();
});
