import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type {
	EntryKind,
	ReviewStatus,
	TagFilterMode,
} from "@/lib/contracts/common";
import type {
	CreateTransactionInput,
	TransactionListFilter,
} from "@/lib/contracts/ledger";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import {
	ledgerResponse,
	readLedgerJson,
	ServiceError,
} from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";

function listFilter(query: URLSearchParams): TransactionListFilter {
	const bool = (name: string) => {
		const value = query.get(name);
		if (value === null) return undefined;
		if (value === "true") return true;
		if (value === "false") return false;
		throw new ServiceError(400, `${name} must be true or false`);
	};
	const rawCategoryIds = query
		.getAll("categoryIds")
		.flatMap((entry) => entry.split(","))
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0);
	const rawTagIds = query
		.getAll("tagIds")
		.flatMap((entry) => entry.split(","))
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0);
	const limit = query.get("limit");
	return {
		accountId: query.get("accountId") ?? undefined,
		onBudget: bool("onBudget"),
		entryKind: (query.get("entryKind") ?? undefined) as EntryKind | undefined,
		transactionId: query.get("transactionId") ?? undefined,
		categoryId: query.get("categoryId") ?? undefined,
		categoryIds: rawCategoryIds.length > 0 ? rawCategoryIds : undefined,
		uncategorized: bool("uncategorized"),
		payeeId: query.get("payeeId") ?? undefined,
		startDate: query.get("startDate") ?? undefined,
		endDate: query.get("endDate") ?? undefined,
		cleared: bool("cleared"),
		reconciled: bool("reconciled"),
		reviewStatus: (query.get("reviewStatus") ?? undefined) as
			| ReviewStatus
			| undefined,
		reviewerId: query.get("reviewerId") ?? undefined,
		attributedUserId: query.get("attributedUserId") ?? undefined,
		goalId: query.get("goalId") ?? undefined,
		isHidden: bool("isHidden"),
		tagIds: rawTagIds.length > 0 ? rawTagIds : undefined,
		tagFilterMode: (query.get("tagFilterMode") ?? undefined) as
			| TagFilterMode
			| undefined,
		hasAttachments: bool("hasAttachments"),
		search: query.get("search") ?? undefined,
		cursor: query.get("cursor") ?? undefined,
		limit: limit === null ? undefined : Number(limit),
	};
}

const service = new TransactionService(db);
const loadService = new BudgetLoadService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/transactions/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					const filter = listFilter(new URL(request.url).searchParams);
					return loadService.loadTransactions(params.budgetId, filter);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.create(
						params.budgetId,
						(await readLedgerJson(request)) as CreateTransactionInput,
						access.budgetRole,
					);
				}, 201),
		},
	},
});
