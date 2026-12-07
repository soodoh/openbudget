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
import type { PayeeListItem } from "@/lib/contracts/ledger";

const budgetId = "budget-1";
const catalogUrl = `/api/budgets/${budgetId}/payees?include=references`;

function makePayee(
	overrides: Partial<PayeeListItem> & Pick<PayeeListItem, "id" | "name">,
): PayeeListItem {
	return {
		budgetId,
		autoCategoryId: null,
		autoCategoryMode: "auto_learn",
		isHidden: false,
		isSystem: false,
		references: {
			transactions: 0,
			splits: 0,
			scheduledTransactions: 0,
			scheduledSplits: 0,
			total: 0,
		},
		...overrides,
	};
}

const grocer = makePayee({
	id: "p-grocer",
	name: "Corner Grocer",
	references: {
		transactions: 3,
		splits: 1,
		scheduledTransactions: 1,
		scheduledSplits: 0,
		total: 5,
	},
});
const landlord = makePayee({
	id: "p-landlord",
	name: "Landlord",
	references: {
		transactions: 1,
		splits: 0,
		scheduledTransactions: 0,
		scheduledSplits: 0,
		total: 1,
	},
});
const opening = makePayee({
	id: "p-opening",
	name: "Starting Balance",
	isSystem: true,
	references: {
		transactions: 2,
		splits: 0,
		scheduledTransactions: 0,
		scheduledSplits: 0,
		total: 2,
	},
});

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
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/settings",
				component: () => <h1>Budget Settings</h1>,
			}),
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/accounts",
				component: () => <h1>All Accounts Register</h1>,
			}),
		]),
		history: createMemoryHistory({
			initialEntries: [`/budgets/${budgetId}/settings/payees`],
		}),
	});
	await render(<RouterProvider router={router} />);
	return { router };
}

function stubPayeesApi(initial: PayeeListItem[]) {
	let payees = initial;
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (method === "GET" && url === catalogUrl) return Response.json(payees);
			if (method === "GET" && url.startsWith(`/api/budgets/${budgetId}/grid`))
				return Response.json({ groups: [] });
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			mutations(url, method, body);
			const payeeId = url.split("/").pop();
			if (method === "PATCH" && payeeId) {
				const target = payees.find(({ id }) => id === payeeId);
				const collision =
					body.name !== undefined &&
					payees.find(
						({ id, name }) =>
							id !== payeeId &&
							name.toLocaleLowerCase() === body.name.trim().toLocaleLowerCase(),
					);
				if (!target) return Response.json({ error: "nope" }, { status: 404 });
				if (collision)
					return Response.json(
						{ error: `A payee named "${body.name}" already exists` },
						{ status: 409 },
					);
				payees = payees.map((row) =>
					row.id === payeeId ? { ...row, ...body } : row,
				);
				return Response.json({ ...target, ...body });
			}
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return { mutations };
}

afterEach(() => vi.unstubAllGlobals());

it("lists payees with their counts and filters them case-insensitively", async () => {
	stubPayeesApi([grocer, landlord, opening]);
	await renderPayeesSettings("viewer");

	const list = page.getByRole("list", { name: "Payees" });
	await expect.element(list.getByText("Corner Grocer")).toBeVisible();
	await expect
		.element(page.getByRole("link", { name: "5 uses of Corner Grocer" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("link", { name: "1 use of Landlord" }))
		.toBeVisible();
	await expect.element(list.getByText("Starting Balance")).toBeVisible();

	await page.getByLabelText("Search payees").fill("  GROC ");
	await expect.element(list.getByText("Corner Grocer")).toBeVisible();
	await expect.element(list.getByText("Landlord")).not.toBeInTheDocument();
	await expect
		.element(list.getByText("Starting Balance"))
		.not.toBeInTheDocument();

	await page.getByLabelText("Search payees").fill("zzz");
	await expect
		.element(page.getByText("No payees match your search."))
		.toBeVisible();
});

it("opens the register filtered to a payee from its count", async () => {
	stubPayeesApi([grocer, landlord]);
	const { router } = await renderPayeesSettings("viewer");

	await page.getByRole("link", { name: "1 use of Landlord" }).click();

	await expect
		.element(page.getByRole("heading", { name: "All Accounts Register" }))
		.toBeVisible();
	expect(router.state.location.pathname).toBe(`/budgets/${budgetId}/accounts`);
	expect(router.state.location.search).toEqual({ payeeId: landlord.id });
});

it.each(["owner", "editor"] as const)(
	"lets %s rename a payee from the Inspector and explains a rejected collision",
	async (role) => {
		const { mutations } = stubPayeesApi([grocer, landlord]);
		await renderPayeesSettings(role);

		await page.getByRole("button", { name: "Corner Grocer" }).click();
		const inspector = page.getByRole("region", { name: "Corner Grocer" });
		await expect.element(inspector).toMatchTextContent("3 transactions");
		await expect.element(inspector).toMatchTextContent("1 split");
		await expect
			.element(inspector.getByRole("link", { name: "View 5 uses in register" }))
			.toBeVisible();

		const nameInput = inspector.getByLabelText("Payee name");
		await nameInput.fill("landlord");
		await inspector.getByRole("button", { name: "Rename" }).click();
		await expect
			.element(inspector.getByRole("alert"))
			.toHaveTextContent('A payee named "landlord" already exists');
		expect(mutations).toHaveBeenLastCalledWith(
			`/api/budgets/${budgetId}/payees/${grocer.id}`,
			"PATCH",
			{ name: "landlord" },
		);
		await expect
			.element(page.getByRole("list", { name: "Payees" }).getByText("Landlord"))
			.toBeVisible();

		await nameInput.fill("Neighborhood Grocer");
		await inspector.getByRole("button", { name: "Rename" }).click();
		await expect
			.element(page.getByRole("region", { name: "Neighborhood Grocer" }))
			.toBeVisible();
		await expect
			.element(
				page
					.getByRole("list", { name: "Payees" })
					.getByRole("button", { name: "Neighborhood Grocer" }),
			)
			.toBeVisible();
		await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
	},
);

it("offers no rename for system payees", async () => {
	stubPayeesApi([grocer, opening]);
	await renderPayeesSettings("owner");

	await page.getByRole("button", { name: "Starting Balance" }).click();
	const inspector = page.getByRole("region", { name: "Starting Balance" });
	await expect
		.element(inspector)
		.toMatchTextContent("System payees can't be renamed");
	await expect
		.element(inspector.getByLabelText("Payee name"))
		.not.toBeInTheDocument();
	await expect
		.element(inspector.getByRole("button", { name: "Rename" }))
		.not.toBeInTheDocument();
});

it("shows Viewers the Inspector without edit controls", async () => {
	const { mutations } = stubPayeesApi([grocer, landlord]);
	await renderPayeesSettings("viewer");

	await page.getByRole("button", { name: "Landlord" }).click();
	const inspector = page.getByRole("region", { name: "Landlord" });
	await expect.element(inspector).toMatchTextContent("1 transaction");
	await expect
		.element(inspector.getByLabelText("Payee name"))
		.not.toBeInTheDocument();
	await expect
		.element(inspector.getByRole("button", { name: "Rename" }))
		.not.toBeInTheDocument();
	expect(mutations).not.toHaveBeenCalled();
});

it("filters the list to hidden payees with the Hidden pill", async () => {
	stubPayeesApi([grocer, { ...landlord, isHidden: true }, opening]);
	await renderPayeesSettings("viewer");

	const list = page.getByRole("list", { name: "Payees" });
	const hiddenPill = page.getByRole("button", { name: "Hidden", exact: true });
	await expect.element(list.getByText("Corner Grocer")).toBeVisible();
	await expect.element(hiddenPill).toHaveAttribute("aria-pressed", "false");

	await hiddenPill.click();
	await expect.element(hiddenPill).toHaveAttribute("aria-pressed", "true");
	await expect
		.element(list.getByRole("button", { name: "Landlord" }))
		.toBeVisible();
	await expect.element(list.getByText("Corner Grocer")).not.toBeInTheDocument();
	await expect
		.element(list.getByText("Starting Balance"))
		.not.toBeInTheDocument();

	await page.getByLabelText("Search payees").fill("grocer");
	await expect
		.element(page.getByText("No hidden payees match your search."))
		.toBeVisible();

	await hiddenPill.click();
	await expect.element(list.getByText("Corner Grocer")).toBeVisible();
});

it("says so when no payees are hidden", async () => {
	stubPayeesApi([grocer]);
	await renderPayeesSettings("viewer");

	await page.getByRole("button", { name: "Hidden", exact: true }).click();
	await expect.element(page.getByText("No hidden payees.")).toBeVisible();
});

it.each(["owner", "editor"] as const)(
	"lets %s hide a system payee from autocomplete and unhide it",
	async (role) => {
		const { mutations } = stubPayeesApi([grocer, opening]);
		await renderPayeesSettings(role);

		await page.getByRole("button", { name: "Starting Balance" }).click();
		const inspector = page.getByRole("region", { name: "Starting Balance" });
		const toggle = inspector.getByRole("switch", {
			name: "Hide from autocomplete",
		});
		await expect.element(toggle).not.toBeChecked();

		await toggle.click();
		expect(mutations).toHaveBeenLastCalledWith(
			`/api/budgets/${budgetId}/payees/${opening.id}`,
			"PATCH",
			{ isHidden: true },
		);
		await expect.element(toggle).toBeChecked();
		const list = page.getByRole("list", { name: "Payees" });
		await page.getByRole("button", { name: "Hidden", exact: true }).click();
		await expect
			.element(list.getByRole("button", { name: "Starting Balance" }))
			.toBeVisible();
		await expect
			.element(list.getByText("Corner Grocer"))
			.not.toBeInTheDocument();

		await toggle.click();
		expect(mutations).toHaveBeenLastCalledWith(
			`/api/budgets/${budgetId}/payees/${opening.id}`,
			"PATCH",
			{ isHidden: false },
		);
		await expect.element(toggle).not.toBeChecked();
		await expect.element(page.getByText("No hidden payees.")).toBeVisible();
	},
);

it("shows Viewers the hide setting read-only", async () => {
	const { mutations } = stubPayeesApi([{ ...landlord, isHidden: true }]);
	await renderPayeesSettings("viewer");

	await page.getByRole("button", { name: "Landlord" }).click();
	const toggle = page
		.getByRole("region", { name: "Landlord" })
		.getByRole("switch", { name: "Hide from autocomplete" });
	await expect.element(toggle).toBeChecked();
	await expect.element(toggle).toBeDisabled();
	expect(mutations).not.toHaveBeenCalled();
});
