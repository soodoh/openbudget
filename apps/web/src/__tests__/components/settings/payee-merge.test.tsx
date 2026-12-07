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

const raw = makePayee({
	id: "p-raw",
	name: "STARBUCKS #1234",
	references: counts({ transactions: 3, splits: 1, scheduledTransactions: 1 }),
});
const starbucks = makePayee({
	id: "p-starbucks",
	name: "Starbucks Coffee",
	autoCategoryId: "cat-coffee",
	autoCategoryMode: "always",
	references: counts({ transactions: 2 }),
});
const landlord = makePayee({
	id: "p-landlord",
	name: "Landlord",
	references: counts({ transactions: 1 }),
});
const opening = makePayee({
	id: "p-opening",
	name: "Starting Balance",
	isSystem: true,
	references: counts({ transactions: 1 }),
});

/** A fake payees API that applies renames and merges to its own catalog. */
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
			if (method === "POST" && url === `${payeesUrl}/merge`) {
				const survivor = payees.find(({ id }) => id === body.survivorId);
				if (!survivor) return Response.json({ error: "nope" }, { status: 404 });
				const merged = payees
					.filter(({ id }) => body.sourceIds.includes(id))
					.reduce(
						(sum, { references }) => sum + references.total,
						survivor.references.total,
					);
				payees = payees
					.filter(({ id }) => !body.sourceIds.includes(id))
					.map((row) =>
						row.id === survivor.id
							? { ...row, references: counts({ transactions: merged }) }
							: row,
					);
				const { isSystem: _, references: __, ...summary } = survivor;
				return Response.json(summary);
			}
			const payeeId = url.split("/").pop();
			if (method === "PATCH") {
				const collision = payees.find(
					({ id, name }) =>
						id !== payeeId &&
						name.toLocaleLowerCase() === body.name.trim().toLocaleLowerCase(),
				);
				if (collision)
					return Response.json(
						{
							error: `A payee named "${body.name}" already exists`,
							code: "payee_name_collision",
							existingPayee: { id: collision.id, name: collision.name },
						},
						{ status: 409 },
					);
				payees = payees.map((row) =>
					row.id === payeeId ? { ...row, name: body.name } : row,
				);
				return Response.json(payees.find(({ id }) => id === payeeId));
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

afterEach(() => vi.unstubAllGlobals());

it.each(["owner", "editor"] as const)(
	"lets %s merge STARBUCKS #1234 into Starbucks Coffee from the payee list",
	async (role) => {
		const { mutations } = stubPayeesApi([landlord, raw, starbucks]);
		await renderPayeesSettings(role);

		const merge = page.getByRole("button", { name: "Merge", exact: true });
		await expect.element(merge).toBeDisabled();
		await page
			.getByRole("checkbox", { name: "Select STARBUCKS #1234" })
			.click();
		await expect.element(merge).toBeDisabled();
		await page
			.getByRole("checkbox", { name: "Select Starbucks Coffee" })
			.click();
		await expect.element(page.getByText("2 selected")).toBeVisible();
		await merge.click();

		const dialog = page.getByRole("dialog", { name: "Merge 2 payees" });
		await expect
			.element(dialog.getByRole("radio", { name: /STARBUCKS #1234/ }))
			.toBeChecked();
		await dialog.getByRole("radio", { name: /Starbucks Coffee/ }).click();
		await expect
			.element(dialog)
			.toMatchTextContent(
				'"STARBUCKS #1234" will be deleted and its 5 uses moved to "Starbucks Coffee"',
			);
		await dialog.getByRole("button", { name: "Merge payees" }).click();

		await expect.element(dialog).not.toBeInTheDocument();
		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
			survivorId: starbucks.id,
			sourceIds: [raw.id],
		});
		await expect
			.element(payeeList().getByText("STARBUCKS #1234"))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("region", { name: "Starbucks Coffee" }))
			.toMatchTextContent("7 transactions");
		await expect.element(page.getByText("2 selected")).not.toBeInTheDocument();
		await expect
			.element(page.getByRole("checkbox", { name: "Select Starbucks Coffee" }))
			.not.toBeChecked();
	},
);

it("keeps a selected system payee as the survivor", async () => {
	const { mutations } = stubPayeesApi([landlord, opening]);
	await renderPayeesSettings("owner");

	await page.getByRole("checkbox", { name: "Select Landlord" }).click();
	await page.getByRole("checkbox", { name: "Select Starting Balance" }).click();
	await page.getByRole("button", { name: "Merge", exact: true }).click();

	const dialog = page.getByRole("dialog", { name: "Merge 2 payees" });
	await expect
		.element(dialog.getByRole("radio", { name: /Starting Balance/ }))
		.toBeChecked();
	await expect
		.element(dialog.getByRole("radio", { name: /Landlord/ }))
		.toBeDisabled();
	await dialog.getByRole("button", { name: "Merge payees" }).click();

	await expect.element(dialog).not.toBeInTheDocument();
	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
		survivorId: opening.id,
		sourceIds: [landlord.id],
	});
});

it("offers to merge into the existing payee when a rename collides", async () => {
	const { mutations } = stubPayeesApi([landlord, raw, starbucks]);
	await renderPayeesSettings("editor");

	await payeeList().getByRole("button", { name: "STARBUCKS #1234" }).click();
	const inspector = page.getByRole("region", { name: "STARBUCKS #1234" });
	await inspector.getByLabelText("Payee name").fill("starbucks coffee");
	await inspector.getByRole("button", { name: "Rename" }).click();

	const prompt = inspector.getByRole("alert");
	await expect
		.element(prompt)
		.toMatchTextContent('A payee named "starbucks coffee" already exists');
	await prompt.getByRole("button", { name: "Cancel" }).click();
	await expect.element(prompt).not.toBeInTheDocument();
	expect(mutations).not.toHaveBeenCalledWith(
		`${payeesUrl}/merge`,
		"POST",
		expect.anything(),
	);

	await inspector.getByRole("button", { name: "Rename" }).click();
	await inspector
		.getByRole("alert")
		.getByRole("button", { name: 'Merge into "Starbucks Coffee"' })
		.click();

	expect(mutations).toHaveBeenLastCalledWith(`${payeesUrl}/merge`, "POST", {
		survivorId: starbucks.id,
		sourceIds: [raw.id],
	});
	await expect
		.element(page.getByRole("region", { name: "Starbucks Coffee" }))
		.toMatchTextContent("7 transactions");
	await expect
		.element(payeeList().getByText("STARBUCKS #1234"))
		.not.toBeInTheDocument();
});

it("shows Viewers no selection or merge controls", async () => {
	const { mutations } = stubPayeesApi([landlord, raw, starbucks]);
	await renderPayeesSettings("viewer");

	await expect.element(payeeList().getByText("Landlord")).toBeVisible();
	await expect
		.element(page.getByRole("checkbox", { name: "Select Landlord" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Merge", exact: true }))
		.not.toBeInTheDocument();
	expect(mutations).not.toHaveBeenCalled();
});
