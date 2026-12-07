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
const payeesUrl = `/api/budgets/${budgetId}/payees`;
const catalogUrl = `${payeesUrl}?include=references`;

function makePayee(
	id: string,
	name: string,
	uses: number,
	isSystem = false,
): PayeeListItem {
	return {
		id,
		budgetId,
		name,
		autoCategoryId: null,
		autoCategoryMode: "auto_learn",
		isHidden: false,
		isSystem,
		references: {
			transactions: uses,
			splits: 0,
			scheduledTransactions: 0,
			scheduledSplits: 0,
			total: uses,
		},
	};
}

const starbucksRaw = makePayee("p-sb-raw", "STARBUCKS #1234", 5);
const starbucks = makePayee("p-sb", "Starbucks", 2);
const acmeInc = makePayee("p-acme-inc", "Acme Inc.", 1);
const acme = makePayee("p-acme", "ACME", 4);
const landlord = makePayee("p-landlord", "Landlord", 1);
const target = makePayee("p-target", "Target", 1);
const targetedAds = makePayee("p-targeted", "Targeted Ads", 1);

/** A fake payees API that applies merges to its own catalog. */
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
				payees = payees.filter(({ id }) => !body.sourceIds.includes(id));
				const { isSystem: _, references: __, ...summary } = survivor;
				return Response.json(summary);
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
const banner = () =>
	page.getByRole("region", { name: "Duplicate suggestions" });
const drawer = () => page.getByRole("dialog", { name: "Possible duplicates" });
const group = (name: string) => drawer().getByRole("group", { name });

afterEach(() => vi.unstubAllGlobals());

it("shows no banner when no payees share a stem", async () => {
	stubPayeesApi([landlord, target, targetedAds]);
	await renderPayeesSettings("owner");

	await expect.element(payeeList()).toMatchTextContent("Targeted Ads");
	await expect.element(banner()).not.toBeInTheDocument();
});

it.each(["owner", "editor"] as const)(
	"lets %s merge each suggested group until the banner clears",
	async (role) => {
		const { mutations } = stubPayeesApi([
			landlord,
			starbucksRaw,
			acmeInc,
			starbucks,
			acme,
		]);
		await renderPayeesSettings(role);

		await expect
			.element(banner())
			.toMatchTextContent("2 groups of possible duplicate payees");
		await banner().getByRole("button", { name: "Review" }).click();

		const starbucksGroup = group("Starbucks, STARBUCKS #1234");
		await expect.element(group("ACME, Acme Inc.")).toBeVisible();
		// The most-used payee is suggested as the name to keep.
		await expect
			.element(starbucksGroup.getByRole("radio", { name: /STARBUCKS #1234/ }))
			.toBeChecked();
		await starbucksGroup.getByRole("radio", { name: /^Starbucks/ }).click();
		await starbucksGroup.getByRole("button", { name: "Merge" }).click();

		expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
			survivorId: starbucks.id,
			sourceIds: [starbucksRaw.id],
		});
		await expect.element(starbucksGroup).not.toBeInTheDocument();
		await drawer().getByRole("button", { name: "Close" }).click();
		await expect
			.element(banner())
			.toMatchTextContent("1 group of possible duplicate payees");
		await expect
			.element(payeeList().getByRole("button", { name: "STARBUCKS #1234" }))
			.not.toBeInTheDocument();

		await banner().getByRole("button", { name: "Review" }).click();
		await group("ACME, Acme Inc.")
			.getByRole("button", { name: "Merge" })
			.click();

		expect(mutations).toHaveBeenLastCalledWith(`${payeesUrl}/merge`, "POST", {
			survivorId: acme.id,
			sourceIds: [acmeInc.id],
		});
		await expect.element(banner()).not.toBeInTheDocument();
		await expect.element(drawer()).not.toBeInTheDocument();
		await expect.element(payeeList()).toMatchTextContent("Starbucks");
		await expect.element(payeeList()).not.toMatchTextContent("Acme Inc.");
	},
);

it("only offers the system payee as the name to keep", async () => {
	const opening = makePayee("p-opening", "Starting Balance", 1, true);
	const copy = makePayee("p-opening-2", "STARTING BALANCE 2", 3);
	const { mutations } = stubPayeesApi([copy, opening]);
	await renderPayeesSettings("owner");

	await banner().getByRole("button", { name: "Review" }).click();
	const systemGroup = group("Starting Balance, STARTING BALANCE 2");
	await expect
		.element(systemGroup.getByRole("radio", { name: /^Starting Balance/ }))
		.toBeChecked();
	await expect
		.element(systemGroup.getByRole("radio", { name: /STARTING BALANCE 2/ }))
		.toBeDisabled();
	await systemGroup.getByRole("button", { name: "Merge" }).click();

	expect(mutations).toHaveBeenCalledWith(`${payeesUrl}/merge`, "POST", {
		survivorId: opening.id,
		sourceIds: [copy.id],
	});
	await expect.element(banner()).not.toBeInTheDocument();
});

it("shows Viewers the suggestions without a Merge action", async () => {
	const { mutations } = stubPayeesApi([starbucksRaw, starbucks, landlord]);
	await renderPayeesSettings("viewer");

	await banner().getByRole("button", { name: "Review" }).click();
	const starbucksGroup = group("Starbucks, STARBUCKS #1234");
	await expect.element(starbucksGroup).toMatchTextContent("5 uses");
	expect(starbucksGroup.getByRole("radio").elements()).toHaveLength(0);
	expect(
		drawer().getByRole("button", { name: "Merge" }).elements(),
	).toHaveLength(0);
	expect(mutations).not.toHaveBeenCalled();
});
