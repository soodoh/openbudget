import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { vi } from "vitest";
import { render } from "vitest-browser-react";
import { PayeesSettings } from "@/components/settings/payees-settings";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	PAYEE_REFERENCE_KIND_KEYS,
	type PayeeListItem,
	type PayeeReferenceCounts,
	type PayeeReferenceKind,
} from "@/lib/contracts/ledger";

/**
 * The single fake payees API and render helper for `Settings > Payees` page tests.
 * When the page or an Inspector section starts a new request, answer it here once.
 */

export const budgetId = "budget-1";
export const payeesUrl = `/api/budgets/${budgetId}/payees`;
export const catalogUrl = `${payeesUrl}?include=references`;

export function payeeCounts(
	partial: Partial<Record<PayeeReferenceKind, number>> = {},
): PayeeReferenceCounts {
	const kinds = Object.fromEntries(
		PAYEE_REFERENCE_KIND_KEYS.map((kind) => [kind, partial[kind] ?? 0]),
	) as Record<PayeeReferenceKind, number>;
	const total = PAYEE_REFERENCE_KIND_KEYS.reduce(
		(sum, kind) => sum + kinds[kind],
		0,
	);
	return { ...kinds, total };
}

export function makePayee(
	overrides: Partial<PayeeListItem> & Pick<PayeeListItem, "id" | "name">,
): PayeeListItem {
	return {
		budgetId,
		autoCategoryId: null,
		autoCategoryMode: "auto_learn",
		isHidden: false,
		isSystem: false,
		references: payeeCounts(),
		...overrides,
	};
}

function mergeCounts(
	rows: readonly PayeeListItem[],
): Partial<Record<PayeeReferenceKind, number>> {
	return Object.fromEntries(
		PAYEE_REFERENCE_KIND_KEYS.map((kind) => [
			kind,
			rows.reduce((sum, row) => sum + row.references[kind], 0),
		]),
	);
}

function toSummary({ isSystem: _, references: __, ...summary }: PayeeListItem) {
	return summary;
}

/** A fake payees API that applies renames, merges, and bulk actions to its own catalog. */
export function stubPayeesApi(initial: PayeeListItem[]) {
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
				const merged = payees.filter(
					({ id }) => id === survivor.id || body.sourceIds.includes(id),
				);
				payees = payees
					.filter(({ id }) => !body.sourceIds.includes(id))
					.map((row) =>
						row.id === survivor.id
							? { ...row, references: payeeCounts(mergeCounts(merged)) }
							: row,
					);
				return Response.json(toSummary(survivor));
			}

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

			const payeeId = url.split("/").pop();
			const target = payees.find(({ id }) => id === payeeId);
			if (method === "PATCH" && target) {
				const collision =
					body.name !== undefined &&
					payees.find(
						({ id, name }) =>
							id !== target.id &&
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
				const updated = { ...target, ...body };
				payees = payees.map((row) => (row.id === target.id ? updated : row));
				return Response.json(toSummary(updated));
			}

			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return { mutations };
}

export async function renderPayeesSettings(role: BudgetRole) {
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
