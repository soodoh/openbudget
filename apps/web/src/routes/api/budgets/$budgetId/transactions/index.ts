import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	isValidReviewStatus,
	isValidTagFilterMode,
	type ReviewStatus,
	type TagFilterMode,
} from "@/lib/contracts/common";
import type {
	CreateTransactionInput,
	TransactionListFilter,
} from "@/lib/contracts/ledger";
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
	const rawReviewStatus = query.get("reviewStatus");
	let reviewStatus: ReviewStatus | undefined;
	if (rawReviewStatus !== null) {
		if (!isValidReviewStatus(rawReviewStatus)) {
			throw new ServiceError(
				400,
				"reviewStatus must be needs_review or reviewed",
			);
		}
		reviewStatus = rawReviewStatus;
	}
	const rawTagIds = query
		.getAll("tagIds")
		.flatMap((entry) => entry.split(","))
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0);
	const rawTagFilterMode = query.get("tagFilterMode");
	let tagFilterMode: TagFilterMode | undefined;
	if (rawTagFilterMode !== null) {
		if (!isValidTagFilterMode(rawTagFilterMode)) {
			throw new ServiceError(
				400,
				"tagFilterMode must be one of: any, all, exclude",
			);
		}
		tagFilterMode = rawTagFilterMode;
	}
	const limit = query.get("limit");
	return {
		accountId: query.get("accountId") ?? undefined,
		categoryId: query.get("categoryId") ?? undefined,
		payeeId: query.get("payeeId") ?? undefined,
		startDate: query.get("startDate") ?? undefined,
		endDate: query.get("endDate") ?? undefined,
		cleared: bool("cleared"),
		reconciled: bool("reconciled"),
		reviewStatus,
		isHidden: bool("isHidden"),
		tagIds: rawTagIds.length > 0 ? rawTagIds : undefined,
		tagFilterMode,
		search: query.get("search") ?? undefined,
		cursor: query.get("cursor") ?? undefined,
		limit: limit === null ? undefined : Number(limit),
	};
}

const service = new TransactionService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/transactions/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.list(
						params.budgetId,
						listFilter(new URL(request.url).searchParams),
					);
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
