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
	type BankAccountLinkDto,
	type BankConnectionDto,
	type BankSyncOverview,
	type BankSyncStatus,
	bankSyncPermissions,
	type LinkBankAccountsInput,
	type PlaidLinkTokenDto,
	type ReconnectSessionDto,
} from "@/lib/contracts/bank-sync";
import type { BudgetRole, SyncMode } from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";

/**
 * The single fake Bank Sync API and render helper for `Settings > Bank Sync`
 * page tests. When the page starts a new request, answer it here once.
 */

export const budgetId = "budget-1";
export const bankSyncUrl = `/api/budgets/${budgetId}/bank-sync`;
export const connectionsUrl = `${bankSyncUrl}/connections`;

export const enabledStatus: BankSyncStatus = { enabled: true };
export const missingKeyStatus: BankSyncStatus = {
	enabled: false,
	reason: "missing_key",
	message:
		"Set OPENBUDGET_ENCRYPTION_KEY_FILE to a file holding a 32-byte key to enable Bank Sync. Generate one with `openssl rand -base64 32`.",
};
export const invalidKeyMessage =
	"OPENBUDGET_ENCRYPTION_KEY_FILE must hold keys in base64 or hex that decode to exactly 32 bytes. Generate one with `openssl rand -base64 32`.";
export const invalidKeyStatus: BankSyncStatus = {
	enabled: false,
	reason: "invalid_key",
	message: invalidKeyMessage,
};

export function makeConnection(
	overrides: Partial<BankConnectionDto> = {},
): BankConnectionDto {
	return {
		id: "connection-1",
		provider: "simplefin",
		displayName: "SimpleFIN (bridge.example.com)",
		status: "active",
		lastError: null,
		externalAccounts: [
			{
				externalAccountId: "ACT-1",
				name: "Everyday Checking",
				institution: "First Bank",
				currency: "USD",
				balance: 123456,
				balanceDate: "2025-12-01",
			},
		],
		providerErrors: [],
		syncIntervalMinutes: 360,
		lastSyncedAt: null,
		nextSyncAt: null,
		syncing: false,
		createdAt: "2025-12-01T00:00:00.000Z",
		updatedAt: "2025-12-01T00:00:00.000Z",
		...overrides,
	};
}

export function makeAccount(
	overrides: Partial<AccountSummary> = {},
): AccountSummary {
	return {
		id: "account-1",
		budgetId,
		name: "Joint Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 0,
		workingBalance: 0,
		clearedBalance: 0,
		unclearedBalance: 0,
		linkedCategoryId: null,
		...overrides,
	};
}

export function makeLink(
	overrides: Partial<BankAccountLinkDto> = {},
): BankAccountLinkDto {
	return {
		id: "link-1",
		bankConnectionId: "connection-1",
		accountId: "account-1",
		accountName: "Joint Checking",
		accountType: "checking",
		externalAccountId: "ACT-1",
		syncMode: "transactions_and_balance",
		syncStartDate: "2025-12-01",
		lastSyncedBalance: 123456,
		lastSyncedBalanceAt: "2025-12-01T12:00:00.000Z",
		warnings: [],
		...overrides,
	};
}

/** A failure the fake API answers with, in the server's error body shape. */
export interface FakeFailure {
	status: number;
	error: string;
	/** For a `429`: sent as `Retry-After` and in the body. */
	retryAfterSeconds?: number;
}

export interface BankSyncApiOptions {
	role: BudgetRole;
	status: BankSyncStatus;
	connections?: BankConnectionDto[];
	/** What a successful connect creates (default: `makeConnection()`). */
	connected?: BankConnectionDto;
	connectFailure?: FakeFailure;
	reconnectFailure?: FakeFailure;
	/** What the health check reports for the connection. */
	refreshed?: Partial<BankConnectionDto>;
	links?: BankAccountLinkDto[];
	/** Budget accounts offered for Link to Existing. */
	accounts?: AccountSummary[];
	linkFailure?: FakeFailure;
	/** Sync Now's answer when refused (e.g. a 429 cooldown). */
	syncFailure?: FakeFailure;
	/** False when a sync of the connection was already running. */
	syncStarted?: boolean;
	/** What a frequency change reports besides the new interval. */
	rescheduled?: Partial<BankConnectionDto>;
	plaidLinkToken?: PlaidLinkTokenDto;
	plaidLinkTokenFailure?: FakeFailure;
	reconnectSession?: ReconnectSessionDto;
	reconnectSessionFailure?: FakeFailure;
}

export function stubBankSyncApi({
	role,
	status,
	connections = [],
	connected = makeConnection(),
	connectFailure,
	reconnectFailure,
	refreshed = {},
	links = [],
	accounts = [],
	linkFailure,
	syncFailure,
	syncStarted = true,
	rescheduled = {},
	plaidLinkToken = {
		linkToken: "link-sandbox-stub-1",
		expiration: "2026-12-13T16:00:00.000Z",
	},
	plaidLinkTokenFailure,
	reconnectSession,
	reconnectSessionFailure,
}: BankSyncApiOptions) {
	const state = { connections: [...connections], links: [...links] };
	const fail = ({ status, error, retryAfterSeconds }: FakeFailure) =>
		retryAfterSeconds === undefined
			? Response.json({ error }, { status })
			: Response.json(
					{ error, retryAfterSeconds },
					{
						status,
						headers: { "Retry-After": String(retryAfterSeconds) },
					},
				);
	const update = (id: string, patch: Partial<BankConnectionDto>) => {
		state.connections = state.connections.map((connection) =>
			connection.id === id ? { ...connection, ...patch } : connection,
		);
		return state.connections.find((connection) => connection.id === id);
	};
	const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
		const method = init.method ?? "GET";
		const connectionMatch = new RegExp(
			`^${connectionsUrl}/([^/]+)(/reconnect-session|/reconnect|/refresh|/links|/sync|/links/[^/]+/sync|/links/[^/]+)?$`,
		).exec(url);
		if (url === bankSyncUrl && method === "GET") {
			const overview: BankSyncOverview = {
				status,
				permissions: bankSyncPermissions(role),
				connections: state.connections,
				links: state.links,
			};
			return Response.json(overview);
		}
		if (url === `${bankSyncUrl}/plaid/link-token` && method === "POST") {
			if (plaidLinkTokenFailure) return fail(plaidLinkTokenFailure);
			return Response.json(plaidLinkToken);
		}
		if (url === connectionsUrl && method === "POST") {
			if (connectFailure) return fail(connectFailure);
			state.connections.push(connected);
			return Response.json(connected, { status: 201 });
		}
		if (connectionMatch && method === "POST") {
			const [, id, action] = connectionMatch;
			if (action === "/links") {
				if (linkFailure) return fail(linkFailure);
				const input = JSON.parse(String(init.body)) as LinkBankAccountsInput;
				const created = input.links.map(({ target, ...entry }, index) =>
					makeLink({
						id: `link-new-${state.links.length + index}`,
						bankConnectionId: id,
						externalAccountId: entry.externalAccountId,
						accountId:
							target.kind === "existing"
								? target.accountId
								: `new-${entry.externalAccountId}`,
						accountName:
							target.kind === "existing"
								? (accounts.find((account) => account.id === target.accountId)
										?.name ?? "")
								: target.name,
						accountType:
							target.kind === "existing"
								? (accounts.find((account) => account.id === target.accountId)
										?.type ?? "checking")
								: target.type,
						syncMode: entry.syncMode ?? "transactions_and_balance",
						syncStartDate: entry.syncStartDate ?? "2025-12-01",
					}),
				);
				state.links.push(...created);
				return Response.json(
					{ links: created, sync: { ok: true, error: null, importedCount: 2 } },
					{ status: 201 },
				);
			}
			if (action?.endsWith("/sync")) {
				if (syncFailure) return fail(syncFailure);
				const connection = update(id, { syncing: true });
				return Response.json(
					{ connection, started: syncStarted },
					{ status: 202 },
				);
			}
			if (action === "/reconnect-session") {
				if (reconnectSessionFailure) return fail(reconnectSessionFailure);
				const found = state.connections.find((c) => c.id === id);
				const session: ReconnectSessionDto =
					reconnectSession ??
					(found?.provider === "teller"
						? {
								provider: "teller",
								applicationId: "app_stub_1",
								environment: "development",
								enrollmentId: "enr_stub_1",
							}
						: {
								provider: "plaid",
								environment: "sandbox",
								linkToken: "link-sandbox-update-stub-1",
								expiration: "2026-12-13T16:00:00.000Z",
							});
				return Response.json(session);
			}
			if (action === "/reconnect") {
				if (reconnectFailure) return fail(reconnectFailure);
				return Response.json(update(id, { status: "active", lastError: null }));
			}
			return Response.json(update(id, refreshed));
		}
		if (connectionMatch?.[2]?.startsWith("/links/") && method === "PATCH") {
			const linkId = connectionMatch[2].slice("/links/".length);
			const input = JSON.parse(String(init.body)) as { syncMode: SyncMode };
			state.links = state.links.map((link) =>
				link.id === linkId ? { ...link, ...input } : link,
			);
			return Response.json(state.links.find((link) => link.id === linkId));
		}
		if (connectionMatch && !connectionMatch[2] && method === "PATCH") {
			const input = JSON.parse(String(init.body)) as {
				syncIntervalMinutes: number;
			};
			return Response.json(
				update(connectionMatch[1], { ...input, ...rescheduled }),
			);
		}
		if (connectionMatch && !connectionMatch[2] && method === "DELETE") {
			state.connections = state.connections.filter(
				(connection) => connection.id !== connectionMatch[1],
			);
			return Response.json({ ok: true });
		}
		if (url === `/api/budgets/${budgetId}/accounts` && method === "GET") {
			return Response.json(accounts);
		}
		throw new Error(`Unexpected request ${method} ${url}`);
	});
	vi.stubGlobal("fetch", fetchMock);
	const requests = (method: string, url: string) =>
		fetchMock.mock.calls
			.filter(([u, init]) => u === url && (init?.method ?? "GET") === method)
			.map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : null));
	/** The background sync ends: the next overview read shows `patch`. */
	const finishSync = (id: string, patch: Partial<BankConnectionDto> = {}) =>
		update(id, { syncing: false, ...patch });
	return { fetchMock, requests, finishSync };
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
