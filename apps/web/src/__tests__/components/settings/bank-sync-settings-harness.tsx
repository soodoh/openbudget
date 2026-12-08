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
import { BankSyncSettings } from "@/components/settings/bank-sync-settings";
import {
	type BankSyncOverview,
	type BankSyncStatus,
	bankSyncPermissions,
} from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";

/**
 * The single fake Bank Sync API and render helper for `Settings > Bank Sync`
 * page tests. When the page starts a new request, answer it here once.
 */

export const budgetId = "budget-1";
export const bankSyncUrl = `/api/budgets/${budgetId}/bank-sync`;

export const enabledStatus: BankSyncStatus = { enabled: true };
export const missingKeyStatus: BankSyncStatus = {
	enabled: false,
	reason: "missing_key",
	message:
		"Set OPENBUDGET_ENCRYPTION_KEY to a 32-byte key to enable Bank Sync. Generate one with `openssl rand -base64 32`.",
};
export const invalidKeyMessage =
	"OPENBUDGET_ENCRYPTION_KEY must be base64 or hex that decodes to exactly 32 bytes. Generate one with `openssl rand -base64 32`.";
export const invalidKeyStatus: BankSyncStatus = {
	enabled: false,
	reason: "invalid_key",
	message: invalidKeyMessage,
};

export function stubBankSyncApi({
	role,
	status,
}: {
	role: BudgetRole;
	status: BankSyncStatus;
}) {
	const overview: BankSyncOverview = {
		status,
		permissions: bankSyncPermissions(role),
	};
	const fetchMock = vi.fn(async (url: string) => {
		if (url === bankSyncUrl) return Response.json(overview);
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", fetchMock);
	return { fetchMock };
}

export async function renderBankSyncSettings() {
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
				path: "budgets/$budgetId/settings/bank-sync",
				component: () => <BankSyncSettings budgetId={budgetId} />,
			}),
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/settings",
				component: () => <h1>Budget Settings</h1>,
			}),
		]),
		history: createMemoryHistory({
			initialEntries: [`/budgets/${budgetId}/settings/bank-sync`],
		}),
	});
	await render(<RouterProvider router={router} />);
	return { router, client };
}
