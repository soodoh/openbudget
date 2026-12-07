import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { PayeesSettings } from "@/components/settings/payees-settings";
import type { BudgetRole } from "@/lib/contracts/common";
import type {
	PayeeListItem,
	PayeeReferenceCounts,
} from "@/lib/contracts/ledger";

const budgetId = "budget-1";
const payeesUrl = `/api/budgets/${budgetId}/payees`;
const catalogUrl = `${payeesUrl}?include=references`;

function counts(
	partial: Partial<Omit<PayeeReferenceCounts, "total">>,
): PayeeReferenceCounts {
	const full = {
		transactions: 0,
		splits: 0,
		scheduledTransactions: 0,
		scheduledSplits: 0,
		...partial,
	};
	return {
		...full,
		total:
			full.transactions +
			full.splits +
			full.scheduledTransactions +
			full.scheduledSplits,
	};
}

function makePayee(
	overrides: Partial<PayeeListItem> & Pick<PayeeListItem, "id" | "name">,
): PayeeListItem {
	return {
		budgetId,
		autoCategoryId: null,
		autoCategoryMode: "auto_learn",
		isHidden: false,
		isSystem: false,
		references: counts({}),
		...overrides,
	};
}

// The worked example: only "Old Cafe" is unused.
const opening = makePayee({
	id: "p-opening",
	name: "Starting Balance",
	isSystem: true,
});
const gym = makePayee({
	id: "p-gym",
	name: "Gym",
	references: counts({ scheduledSplits: 1 }),
});
const oldCafe = makePayee({ id: "p-old-cafe", name: "Old Cafe" });

/** A fake payees API that applies bulk hides and deletes to its own catalog. */
function stubPayeesApi(initial: PayeeListItem[]) {
	let payees = initial;
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (method === "GET" && url === catalogUrl) return Response.json(payees);
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			mutations(url, method, body);
			if (method === "POST" && url === `${payeesUrl}/bulk`) {
				const ids: string[] = body.payeeIds;
				payees =
					body.action === "delete"
						? payees.filter(({ id }) => !ids.includes(id))
						: payees.map((row) =>
								ids.includes(row.id) ? { ...row, isHidden: true } : row,
							);
				return Response.json({ count: ids.length });
			}
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return { mutations };
}

async function renderPayeesSettings(role: BudgetRole) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<Outlet />
			</QueryClientProvider>
		),
	});
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/settings/payees",
				component: () => <PayeesSettings budgetId={budgetId} role={role} />,
			}),
		]),
		history: createMemoryHistory({
			initialEntries: [`/budgets/${budgetId}/settings/payees`],
		}),
	});
	await render(<RouterProvider router={router} />);
}

const payeeList = () => page.getByRole("list", { name: "Payees" });
const checkbox = (name: string) =>
	page.getByRole("checkbox", { name: `Select ${name}` });

afterEach(() => vi.unstubAllGlobals());

it("selects only the unused payees, never system payees", async () => {
	stubPayeesApi([gym, oldCafe, opening]);
	await renderPayeesSettings("owner");

	await checkbox("Gym").click();
	await page.getByRole("button", { name: "Select Unused" }).click();

	await expect.element(checkbox("Old Cafe")).toBeChecked();
	await expect.element(checkbox("Gym")).not.toBeChecked();
	await expect.element(checkbox("Starting Balance")).not.toBeChecked();
	await expect.element(page.getByText("1 selected")).toBeVisible();
});

it("selects every unused payee in the budget, not just the rows the search shows", async () => {
	const oldDiner = makePayee({
		id: "p-old-diner",
		name: "Old Diner",
		isHidden: true,
	});
	const { mutations } = stubPayeesApi([gym, oldCafe, oldDiner, opening]);
	await renderPayeesSettings("owner");

	await page.getByRole("searchbox", { name: "Search payees" }).fill("cafe");
	await page.getByRole("button", { name: "Select Unused" }).click();

	await expect.element(page.getByText("2 selected")).toBeVisible();
	await page.getByRole("button", { name: "Hide", exact: true }).click();
	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/bulk`, "POST", {
		action: "hide",
		payeeIds: [oldCafe.id, oldDiner.id],
	});
});

it.each(["owner", "editor"] as const)(
	"lets %s hide the selected payees",
	async (role) => {
		const { mutations } = stubPayeesApi([gym, oldCafe, opening]);
		await renderPayeesSettings(role);

		const hide = page.getByRole("button", { name: "Hide", exact: true });
		await expect.element(hide).toBeDisabled();
		await checkbox("Gym").click();
		await checkbox("Old Cafe").click();
		await hide.click();

		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/bulk`, "POST", {
			action: "hide",
			payeeIds: [gym.id, oldCafe.id],
		});
		await expect
			.element(
				payeeList().getByRole("listitem").filter({ hasText: "Old Cafe" }),
			)
			.toMatchTextContent("Hidden");
		await expect.element(page.getByText("2 selected")).not.toBeInTheDocument();
	},
);

it.each(["owner", "editor"] as const)(
	"lets %s delete the unused payees after confirming",
	async (role) => {
		const { mutations } = stubPayeesApi([gym, oldCafe, opening]);
		await renderPayeesSettings(role);

		await page.getByRole("button", { name: "Select Unused" }).click();
		await page.getByRole("button", { name: "Delete", exact: true }).click();

		const dialog = page.getByRole("dialog", { name: "Delete 1 payee" });
		await expect.element(dialog).toMatchTextContent('"Old Cafe"');
		expect(mutations).not.toHaveBeenCalled();
		await dialog.getByRole("button", { name: "Delete payees" }).click();

		await expect.element(dialog).not.toBeInTheDocument();
		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/bulk`, "POST", {
			action: "delete",
			payeeIds: [oldCafe.id],
		});
		await expect
			.element(payeeList().getByText("Old Cafe"))
			.not.toBeInTheDocument();
		await expect.element(payeeList().getByText("Gym")).toBeVisible();
	},
);

it("explains why used or system payees can't be deleted", async () => {
	const { mutations } = stubPayeesApi([gym, oldCafe, opening]);
	await renderPayeesSettings("owner");

	await checkbox("Gym").click();
	await checkbox("Old Cafe").click();
	await checkbox("Starting Balance").click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();

	const dialog = page.getByRole("dialog", { name: "Delete 3 payees" });
	await expect
		.element(dialog.getByRole("alert"))
		.toMatchTextContent('"Gym", "Starting Balance"');
	await expect
		.element(dialog.getByRole("button", { name: "Delete payees" }))
		.toBeDisabled();
	expect(mutations).not.toHaveBeenCalled();
});

it("offers Viewers no bulk actions", async () => {
	stubPayeesApi([gym, oldCafe, opening]);
	await renderPayeesSettings("viewer");

	await expect.element(payeeList().getByText("Old Cafe")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Select Unused" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Hide", exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Delete", exact: true }))
		.not.toBeInTheDocument();
});
