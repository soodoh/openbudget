import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import type * as React from "react";
import { vi } from "vitest";
import { render } from "vitest-browser-react";
import { TransactionRegister } from "@/components/register/transaction-register";
import type { PendingTransactionDto } from "@/lib/contracts/bank-sync";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type { GoalDto } from "@/lib/contracts/goals";
import type {
	AccountSummary,
	AttachmentSummary,
	BulkTransactionInput,
	TagSummary,
	TransactionDto,
} from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import type {
	PreviewTransactionRuleInput,
	TransactionRulePreview,
} from "@/lib/contracts/transaction-rules";
import { HideAmountsProvider } from "@/lib/hide-amounts";
import { makeAccount } from "../../account-fixture";

export const registerBudgetId = "budget-1";
export const registerApi = `/api/budgets/${registerBudgetId}`;
const registerAccountId = "acc-checking";

/** A plain Checking row; override what the test is about. */
export function makeTransaction(
	overrides: Partial<TransactionDto> & Pick<TransactionDto, "id">,
): TransactionDto {
	return {
		accountId: registerAccountId,
		accountName: "Checking",
		date: "2026-04-23",
		amount: -575,
		payeeId: null,
		payeeName: null,
		categoryId: null,
		categoryName: null,
		memo: null,
		originalStatement: null,
		cleared: false,
		reconciled: false,
		reviewStatus: "reviewed",
		reviewerId: null,
		reviewNote: null,
		isHidden: false,
		transferTransactionId: null,
		scheduledTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [],
		splits: [],
		...overrides,
	};
}

type NamedRow = { id: string; name: string };

export interface RegisterApiOptions {
	/** The Budget's accounts; one Checking account by default. */
	accounts?: AccountSummary[];
	/** The grid's Category Groups; "Everyday" with "Coffee" by default. */
	groups?: { id: string; name: string; categories: NamedRow[] }[];
	/** Scheduled Transactions the Scheduled section lists. */
	scheduled?: ScheduledTransactionDto[];
	/** Zero-Based Mode unless a test needs Forecast Mode. */
	mode?: BudgetMode;
	/** The Budget's Goals, in Forecast Mode only. */
	goals?: Partial<GoalDto>[];
	/** Answers a bulk link by failing with this 422 message. */
	goalLinkFailure?: string;
	tags?: TagSummary[];
	/** Past matches the Quick Rule Composer's preview returns. */
	preview?: TransactionRulePreview;
	/** The row a PATCH saves; by default the request's tags and flags are applied. */
	saveTransaction?: (
		current: TransactionDto,
		body: Record<string, unknown>,
	) => TransactionDto;
	/** The rows that replace a matched row after Unmatch. */
	unmatch?: (current: TransactionDto) => TransactionDto[];
	/** The rows (by id) that replace an auto-paired transfer after Unlink. */
	unlink?: (current: TransactionDto) => TransactionDto[];
	/** Pending Transactions the Pending section lists. */
	pending?: PendingTransactionDto[];
	/** The ledger row Enter Now creates; the pending row then leaves the list. */
	enterNow?: (pending: PendingTransactionDto) => TransactionDto;
	/** Attachments each transaction starts with, by transaction id. */
	attachments?: Record<string, AttachmentSummary[]>;
	/**
	 * Answers an upload. Return the saved Attachment, or a `{ status, error }`
	 * the API would reject it with. By default the file is saved as sent.
	 */
	uploadAttachment?: (
		file: File,
		current: AttachmentSummary[],
	) => AttachmentSummary | { status: number; error: string };
	/**
	 * Makes fetching an Attachment's file fail. Return `{ status, body }` to
	 * reject it: an object `body` is sent as JSON (the API's `{ error }` shape),
	 * a string as raw text, and none as an empty body. Return nothing to serve
	 * the file. By default every file is served.
	 */
	failAttachmentFile?: (
		attachmentId: string,
	) => { status: number; body?: unknown } | undefined;
}

export function makeAttachment(
	overrides: Partial<AttachmentSummary> & Pick<AttachmentSummary, "id">,
): AttachmentSummary {
	return {
		budgetId: registerBudgetId,
		transactionId: "tx-1",
		filename: "receipt.png",
		mimeType: "image/png",
		sizeBytes: 2048,
		sha256: "0".repeat(64),
		uploadedByUserId: null,
		createdAt: "2026-04-23T10:00:00.000Z",
		...overrides,
	};
}

function applyPatch(
	current: TransactionDto,
	body: Record<string, unknown>,
	tags: readonly TagSummary[],
): TransactionDto {
	const { tagIds, ...fields } = body;
	return {
		...current,
		...(fields as Partial<TransactionDto>),
		...(Array.isArray(tagIds) && {
			tags: tags
				.filter((tag) => tagIds.includes(tag.id))
				.map(({ id, name, color, isArchived }) => ({
					id,
					name,
					color,
					isArchived,
				})),
		}),
	};
}

function applyGoalLink(
	rows: TransactionDto[],
	input: Extract<BulkTransactionInput, { action: "set_goal_link" }> & {
		transactionIds: string[];
	},
): TransactionDto[] {
	const { goalId = null, goalLinkKind = null } = input;
	const link = { goalId, goalLinkKind };
	return rows.map((tx) => {
		if (!input.transactionIds.includes(tx.id)) return tx;
		return tx.splits.length > 0
			? { ...tx, splits: tx.splits.map((line) => ({ ...line, ...link })) }
			: { ...tx, ...link };
	});
}

/**
 * A fake ledger API for the Register: GETs for the page, PATCH saves a row
 * (and the next list fetch returns it), rules/preview answers the Quick Rule
 * Composer, and POST rules records the saved Quick Rule.
 */
export function stubRegisterApi(
	role: BudgetRole,
	rows: TransactionDto[],
	{
		accounts = [
			makeAccount({
				id: registerAccountId,
				budgetId: registerBudgetId,
				name: "Checking",
				type: "checking",
			}),
		],
		groups = [
			{
				id: "g-everyday",
				name: "Everyday",
				categories: [{ id: "c-coffee", name: "Coffee" }],
			},
		],
		scheduled = [],
		mode = "zero_based",
		goals = [],
		goalLinkFailure,
		tags = [],
		preview = { total: 0, rows: [] },
		saveTransaction,
		unmatch,
		unlink,
		pending = [],
		enterNow,
		attachments = {},
		uploadAttachment,
		failAttachmentFile,
	}: RegisterApiOptions = {},
) {
	let transactions = rows;
	let pendingRows = pending;
	const attachmentsByTransaction = new Map(Object.entries(attachments));
	const mutations = vi.fn();
	const attachmentUploads: File[] = [];
	const attachmentDeletes: string[] = [];
	const transactionListRequests: string[] = [];
	const previews: PreviewTransactionRuleInput[] = [];
	const api = registerApi;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (method === "GET") {
				if (url === "/api/budgets")
					return Response.json([
						{
							id: registerBudgetId,
							name: "Household",
							currency: "USD",
							mode,
							timezone: "UTC",
							role,
						},
					]);
				if (url === `${api}/accounts`) return Response.json(accounts);
				if (url.startsWith(`${api}/transactions?`)) {
					const params = new URL(url, "http://localhost").searchParams;
					transactionListRequests.push(url);
					const tagIds = params.getAll("tagIds");
					const reviewStatus = params.get("reviewStatus");
					const counted = transactions
						.map((tx) => ({
							...tx,
							attachmentCount:
								attachmentsByTransaction.get(tx.id)?.length ??
								tx.attachmentCount,
						}))
						.filter(
							(tx) =>
								(params.get("hasAttachments") !== "true" ||
									(tx.attachmentCount ?? 0) > 0) &&
								(!reviewStatus || tx.reviewStatus === reviewStatus) &&
								(tagIds.length === 0 ||
									tx.tags.some((tag) => tagIds.includes(tag.id))),
						);
					return Response.json({
						transactions: counted,
						nextCursor: null,
						hiddenCount: 0,
					});
				}
				if (url.startsWith(`${api}/grid?`))
					return Response.json({
						currency: "USD",
						groups,
					});
				if (url === `${api}/goals` && mode === "forecast")
					return Response.json({
						goals,
						totalPlannedGoals: 0,
						accountAllocations: [],
					});
				if (url === `${api}/tags`) return Response.json(tags);
				if (url === `${api}/imports/mappings`) return Response.json([]);
				if (url === `${api}/payees`) return Response.json([]);
				if (url === `${api}/scheduled-transactions`)
					return Response.json(scheduled);
				if (url === `${api}/bank-sync/pending`)
					return Response.json(pendingRows);
			}
			const attachmentList = /\/transactions\/([^/]+)\/attachments$/.exec(url);
			if (attachmentList) {
				const transactionId = attachmentList[1];
				const current = attachmentsByTransaction.get(transactionId) ?? [];
				if (method === "GET") return Response.json(current);
				if (method === "POST") {
					const form = init?.body;
					if (!(form instanceof FormData))
						throw new Error("Attachment uploads must send FormData");
					const file = form.get("file") as File;
					attachmentUploads.push(file);
					const result = uploadAttachment
						? uploadAttachment(file, current)
						: makeAttachment({
								id: `att-${file.name}`,
								transactionId,
								filename: file.name,
								mimeType: file.type as AttachmentSummary["mimeType"],
								sizeBytes: file.size,
							});
					if ("error" in result)
						return Response.json(
							{ error: result.error },
							{ status: result.status },
						);
					attachmentsByTransaction.set(transactionId, [...current, result]);
					return Response.json(result, { status: 201 });
				}
			}
			const attachmentFile = /\/attachments\/([^/]+)$/.exec(url);
			if (attachmentFile && method === "GET") {
				const failure = failAttachmentFile?.(attachmentFile[1]);
				if (failure) {
					if (failure.body === undefined)
						return new Response(null, { status: failure.status });
					return typeof failure.body === "string"
						? new Response(failure.body, { status: failure.status })
						: Response.json(failure.body, { status: failure.status });
				}
				return new Response(
					new Blob(["%PDF-1.4"], { type: "application/pdf" }),
				);
			}
			if (attachmentFile && method === "DELETE") {
				const [transactionId, current] =
					[...attachmentsByTransaction].find(([, list]) =>
						list.some(({ id }) => id === attachmentFile[1]),
					) ?? [];
				if (transactionId && current) {
					attachmentsByTransaction.set(
						transactionId,
						current.filter(({ id }) => id !== attachmentFile[1]),
					);
				}
				attachmentDeletes.push(attachmentFile[1]);
				return Response.json({ ok: true });
			}
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			if (method === "POST" && url === `${api}/rules/preview`) {
				previews.push(body);
				return Response.json(preview);
			}
			mutations(url, method, body);
			if (
				url === `${api}/transactions/bulk` &&
				body.action === "set_goal_link"
			) {
				if (goalLinkFailure)
					return Response.json({ error: goalLinkFailure }, { status: 422 });
				transactions = applyGoalLink(transactions, body);
				return Response.json({ ok: true, count: body.transactionIds.length });
			}
			if (method === "POST" && url === `${api}/transactions`) {
				const created = makeTransaction({ id: "tx-created", ...body });
				transactions = [created, ...transactions];
				return Response.json(created, { status: 201 });
			}
			const patched = transactions.find(
				(tx) => url === `${api}/transactions/${tx.id}`,
			);
			if (method === "PATCH" && patched) {
				const saved = saveTransaction
					? saveTransaction(patched, body)
					: applyPatch(patched, body, tags);
				transactions = transactions.map((tx) =>
					tx.id === saved.id ? saved : tx,
				);
				return Response.json(saved);
			}
			const unmatched = transactions.find(
				(tx) => url === `${api}/bank-sync/transactions/${tx.id}/unmatch`,
			);
			if (method === "POST" && unmatched && unmatch) {
				const [restored, imported] = unmatch(unmatched);
				transactions = transactions.flatMap((tx) =>
					tx.id === unmatched.id ? [restored, imported] : [tx],
				);
				return Response.json({
					restoredId: restored.id,
					importedId: imported.id,
				});
			}
			const unlinked = transactions.find(
				(tx) => url === `${api}/bank-sync/transactions/${tx.id}/unlink`,
			);
			if (method === "POST" && unlinked && unlink) {
				const replaced = new Map(unlink(unlinked).map((tx) => [tx.id, tx]));
				transactions = transactions.map((tx) => replaced.get(tx.id) ?? tx);
				return Response.json({ transactionIds: [...replaced.keys()] });
			}
			const entered = pendingRows.find(
				(row) => url === `${api}/bank-sync/pending/${row.id}/enter`,
			);
			if (method === "POST" && entered && enterNow) {
				const created = enterNow(entered);
				pendingRows = pendingRows.filter((row) => row.id !== entered.id);
				transactions = [created, ...transactions];
				return Response.json(created);
			}
			if (method === "POST" && url === `${api}/rules`)
				return Response.json(
					{ id: "r-quick", ...body, priority: 0 },
					{ status: 201 },
				);
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return {
		mutations,
		previews,
		attachmentUploads,
		attachmentDeletes,
		transactionListRequests,
	};
}

export interface RenderRegisterOptions {
	queryClient?: QueryClient;
	/**
	 * Mounts the Register in a memory router with these extra pages, for flows
	 * that navigate away (such as "Open in Studio…").
	 */
	routes?: Record<string, () => React.ReactNode>;
	/** Renders with Hide Amounts on. Ignored with `routes`. */
	hideAmounts?: boolean;
}

/**
 * The Register mounted in a memory router, so its links resolve. Omit
 * `accountId` for the All Accounts view.
 */
export function registerInRouter(
	props: React.ComponentProps<typeof TransactionRegister>,
	queryClient: QueryClient,
	routes: NonNullable<RenderRegisterOptions["routes"]> = {},
) {
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={queryClient}>
				<Outlet />
			</QueryClientProvider>
		),
	});
	const registerPath = props.accountId
		? `budgets/$budgetId/accounts/$accountId`
		: `budgets/$budgetId/accounts`;
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: registerPath,
				component: () => <TransactionRegister {...props} />,
			}),
			...Object.entries(routes).map(([path, component]) =>
				createRoute({ getParentRoute: () => root, path, component }),
			),
		]),
		history: createMemoryHistory({
			initialEntries: [
				props.accountId
					? `/budgets/${props.budgetId}/accounts/${props.accountId}`
					: `/budgets/${props.budgetId}/accounts`,
			],
		}),
	});
	return { router, element: <RouterProvider router={router} /> };
}

/** Renders the Register for one account, with a fresh QueryClient by default. */
export function renderRegister(
	props: React.ComponentProps<typeof TransactionRegister> = {
		budgetId: registerBudgetId,
		accountId: registerAccountId,
	},
	{
		queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		}),
		routes,
		hideAmounts = false,
	}: RenderRegisterOptions = {},
) {
	if (!routes) {
		return {
			queryClient,
			router: null,
			renderResult: render(
				<QueryClientProvider client={queryClient}>
					<HideAmountsProvider hideAmounts={hideAmounts}>
						<TransactionRegister {...props} />
					</HideAmountsProvider>
				</QueryClientProvider>,
			),
		};
	}
	const { router, element } = registerInRouter(props, queryClient, routes);
	return {
		queryClient,
		router,
		renderResult: render(element),
	};
}
