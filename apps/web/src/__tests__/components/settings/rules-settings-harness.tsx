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
import type { RuleEditorTarget } from "@/components/rules/rule-editor-draft";
import { RulesSettings } from "@/components/rules/rules-settings";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type { LinkableGoal } from "@/lib/contracts/goals";
import type { TransactionDto } from "@/lib/contracts/ledger";
import type {
	ApplyTransactionRulesInput,
	PreviewTransactionRuleInput,
	TransactionRuleApplyPreview,
	TransactionRuleApplyResult,
	TransactionRuleDto,
	TransactionRulePreview,
	TransactionRuleUndoResult,
	TransactionXRay,
	TransactionXRayInput,
} from "@/lib/contracts/transaction-rules";

/**
 * The single fake API and render helper for `Settings > Rules` page tests.
 * When the page starts a new request, answer it here once.
 */

export const budgetId = "budget-1";
export const rulesUrl = `/api/budgets/${budgetId}/rules`;

export function makeRule(
	overrides: Partial<TransactionRuleDto> & Pick<TransactionRuleDto, "id">,
): TransactionRuleDto {
	return {
		budgetId,
		name: overrides.id,
		priority: 0,
		enabled: true,
		stopProcessing: false,
		conditions: [
			{
				field: "originalStatement",
				enabled: true,
				operator: "contains",
				value: overrides.id,
			},
		],
		actions: {
			classification: { type: "unchanged" },
			addTagIds: [],
			removeTagIds: [],
		},
		hasWarning: false,
		warningMessage: null,
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-03-01T00:00:00.000Z",
		...overrides,
	};
}

/** An X-Ray answer for a plain uncategorized row that no rule touched. */
export function makeXRay(
	overrides: Partial<TransactionXRay> = {},
): TransactionXRay {
	const snapshot = {
		accountId: "a-checking",
		amount: -550,
		payeeName: "SQ *BLUE BOTTLE 0423",
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: null,
		tagIds: [],
		isHidden: false,
		reviewStatus: "needs_review" as const,
		reviewerId: null,
	};
	return {
		transactionId: null,
		date: null,
		originalStatement: "SQ *BLUE BOTTLE 0423",
		reconciled: false,
		alreadySplit: false,
		entryKind: "normal",
		before: snapshot,
		after: snapshot,
		steps: [],
		fallback: { status: "skipped", reason: "no_payee" },
		...overrides,
	};
}

/** A ledger row as the register lists it. */
export function makeTransaction(
	overrides: Partial<TransactionDto> & Pick<TransactionDto, "id">,
): TransactionDto {
	return {
		accountId: "a-checking",
		accountName: "Checking",
		date: "2026-03-10",
		amount: -550,
		payeeId: null,
		payeeName: "SQ *BLUE BOTTLE 0423",
		categoryId: null,
		categoryName: null,
		memo: null,
		originalStatement: "SQ *BLUE BOTTLE 0423",
		cleared: false,
		reconciled: false,
		reviewStatus: "needs_review",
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

const catalog = {
	payees: [
		{
			id: "p-blue-bottle",
			budgetId,
			name: "Blue Bottle",
			autoCategoryId: null,
			autoCategoryMode: "auto_learn",
			isHidden: false,
		},
	],
	accounts: [
		{ id: "a-checking", budgetId, name: "Checking" },
		{ id: "a-savings", budgetId, name: "Savings" },
	],
	tags: [{ id: "t-coffee", budgetId, name: "Coffee Runs", color: "amber" }],
	grid: {
		groups: [
			{
				id: "g-everyday",
				name: "Everyday",
				categories: [
					{ id: "c-coffee", name: "Coffee" },
					// Auto-Split lines (#131).
					{ id: "c-groceries", name: "Groceries" },
					{ id: "c-household", name: "Household" },
					{ id: "c-gas", name: "Gas" },
				],
			},
		],
	},
};

/**
 * A fake rules API that saves creates, toggles, reorders, and deletes into its
 * own list, answers Matches counts from `matches`, and answers the editor's
 * preview from `preview`. Retroactive apply answers come from `applyPreview`,
 * `apply`, and `undo`; return a `Response` to answer with an error. X-Ray
 * answers come from `xray`, and its ledger picker lists `transactions`. Goals
 * are answered only when `goals` is set, so a Zero-Based page must not ask.
 */
export function stubRulesApi(
	initial: TransactionRuleDto[],
	matches: Record<string, number> = {},
	{
		preview = () => ({ total: 0, rows: [] }),
		applyPreview = ({ ruleId }) => ({
			ruleId: ruleId ?? null,
			willUpdate: 0,
			reconciledMatched: 0,
			alreadySplitGuarded: 0,
			previewVersion: "v1",
		}),
		apply = () => ({ batchId: null, updatedCount: 0, expiresAt: null }),
		undo = () => ({ restoredCount: 0 }),
		xray = () => makeXRay(),
		transactions = [],
		members = [],
		goals,
	}: {
		preview?: (body: PreviewTransactionRuleInput) => TransactionRulePreview;
		applyPreview?: (body: {
			ruleId: string | null;
		}) => TransactionRuleApplyPreview;
		apply?: (
			body: ApplyTransactionRulesInput,
		) => TransactionRuleApplyResult | Response;
		undo?: (body: { batchId: string }) => TransactionRuleUndoResult | Response;
		xray?: (body: TransactionXRayInput) => TransactionXRay;
		/** Ledger rows the X-Ray picker lists. */
		transactions?: TransactionDto[];
		/** Budget members returned by `/api/budgets/:id/members`. */
		members?: Array<{
			id: string;
			budgetId: string;
			userId: string;
			name: string;
			email: string;
			role: BudgetRole;
		}>;
		/** The Budget's Goals, for a Forecast Mode page. */
		goals?: LinkableGoal[];
	} = {},
) {
	let rules = initial;
	let created = 0;
	const mutations = vi.fn();
	const ordered = () => rules.map((rule, priority) => ({ ...rule, priority }));
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			if (method === "GET") {
				if (url === rulesUrl) return Response.json(ordered());
				if (url === `${rulesUrl}/matches`)
					return Response.json(
						Object.fromEntries(rules.map(({ id }) => [id, matches[id] ?? 0])),
					);
				if (url === `/api/budgets/${budgetId}/payees`)
					return Response.json(catalog.payees);
				if (url === `/api/budgets/${budgetId}/accounts`)
					return Response.json(catalog.accounts);
				if (url === `/api/budgets/${budgetId}/members`)
					return Response.json(members);
				if (goals && url === `/api/budgets/${budgetId}/goals`)
					return Response.json({ goals });
				if (url === `/api/budgets/${budgetId}/tags`)
					return Response.json(catalog.tags);
				if (url.startsWith(`/api/budgets/${budgetId}/grid`))
					return Response.json(catalog.grid);
				if (url.startsWith(`/api/budgets/${budgetId}/transactions?`))
					return Response.json({
						transactions,
						nextCursor: null,
						hiddenCount: 0,
					});
			}
			const body = init?.body ? JSON.parse(String(init.body)) : undefined;
			mutations(url, method, body);

			if (method === "POST" && url === `${rulesUrl}/preview`) {
				return Response.json(preview(body));
			}
			if (method === "POST" && url === `${rulesUrl}/apply-preview`) {
				return Response.json(applyPreview(body));
			}
			if (method === "POST" && url === `${rulesUrl}/apply`) {
				const result = apply(body);
				return result instanceof Response ? result : Response.json(result);
			}
			if (method === "POST" && url === `${rulesUrl}/undo`) {
				const result = undo(body);
				return result instanceof Response ? result : Response.json(result);
			}
			if (method === "POST" && url === `${rulesUrl}/xray`) {
				return Response.json(xray(body));
			}
			if (method === "POST" && url === rulesUrl) {
				created += 1;
				const { position, ...fields } = body;
				const rule = makeRule({ id: `r-new-${created}`, ...fields });
				rules = [...rules];
				rules.splice(position ?? rules.length, 0, rule);
				return Response.json(rule, { status: 201 });
			}
			if (method === "PUT" && url === `${rulesUrl}/reorder`) {
				const ids: string[] = body.orderedIds;
				rules = ids.flatMap((id) => rules.filter((rule) => rule.id === id));
				return Response.json(ordered());
			}
			const ruleId = url.split("/").pop();
			const target = rules.find(({ id }) => id === ruleId);
			if (method === "PATCH" && target) {
				const updated = { ...target, ...body };
				rules = rules.map((rule) => (rule.id === target.id ? updated : rule));
				return Response.json(updated);
			}
			if (method === "DELETE" && target) {
				rules = rules.filter((rule) => rule.id !== target.id);
				return Response.json({ deletedRuleId: target.id });
			}
			throw new Error(`Unexpected request ${method} ${url}`);
		}),
	);
	return { mutations };
}

export async function renderRulesSettings(
	role: BudgetRole,
	{
		mode = "zero_based",
		showAttributionOnSolo,
		initialEditor,
	}: {
		mode?: BudgetMode;
		showAttributionOnSolo?: boolean;
		initialEditor?: RuleEditorTarget;
	} = {},
) {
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
				path: "budgets/$budgetId/settings/rules",
				component: () => (
					<RulesSettings
						budgetId={budgetId}
						role={role}
						mode={mode}
						currency="USD"
						showAttributionOnSolo={showAttributionOnSolo}
						initialEditor={initialEditor}
					/>
				),
			}),
			createRoute({
				getParentRoute: () => root,
				path: "budgets/$budgetId/settings",
				component: () => <h1>Budget Settings</h1>,
			}),
		]),
		history: createMemoryHistory({
			initialEntries: [`/budgets/${budgetId}/settings/rules`],
		}),
	});
	await render(<RouterProvider router={router} />);
	return { router };
}
