import { inArray } from "drizzle-orm";
import { z } from "zod";
import { transaction } from "@/db/schema";
import {
	ENTRY_KINDS,
	isValidDay,
	REVIEW_STATUSES,
} from "@/lib/contracts/common";
import type * as Ledger from "@/lib/contracts/ledger";
import { getMinorUnitExponent } from "@/lib/currency";
import { BudgetService } from "@/lib/services/budget-service";
import type { LedgerDb } from "@/lib/services/payee-service";
import { createTransactionApplyingRules } from "@/lib/services/transaction-rule-create";
import { TransactionService } from "@/lib/services/transaction-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import { ApiV1Error, dataEnvelope, defineBudgetEndpoint } from "../endpoint";
import { currencyFields } from "../schemas";

const minor = (what: string) =>
	z.int().describe(`${what}, an integer in minor units of the Budget currency`);
const day = z
	.string()
	.refine(isValidDay, "Expected a valid YYYY-MM-DD date")
	.describe("A calendar day, YYYY-MM-DD");
const id = z.string().min(1);
const tagIds = z.array(id).describe("Ids of the Tags on it");

export const apiV1TransactionSplitSchema = apiV1Component(
	"TransactionSplit",
	z
		.object({
			id: z.string(),
			category_id: z.string().nullable(),
			payee_id: z.string().nullable(),
			transfer_account_id: z
				.string()
				.nullable()
				.describe("Set when the line is a transfer to another account"),
			transfer_transaction_id: z
				.string()
				.nullable()
				.describe("The transaction on the other side of a transfer line"),
			amount: minor("The line's amount, signed like its transaction"),
			memo: z.string().nullable(),
			tag_ids: tagIds,
		})
		.describe("One line of a split transaction"),
);

export const apiV1TransactionSchema = apiV1Component(
	"Transaction",
	z
		.object({
			id: z.string(),
			account_id: z.string(),
			date: z.string().describe("A calendar day, YYYY-MM-DD"),
			amount: minor("Negative for an outflow, positive for an inflow"),
			payee_id: z.string().nullable(),
			payee_name: z.string().nullable(),
			category_id: z
				.string()
				.nullable()
				.describe("Always null on a split; the lines carry the Categories"),
			memo: z.string().nullable(),
			original_statement: z
				.string()
				.nullable()
				.describe("The bank's raw description, fixed once created"),
			cleared: z.boolean(),
			reconciled: z.boolean(),
			review_status: z
				.enum(REVIEW_STATUSES)
				.describe("`needs_review` rows are in the Review Queue"),
			reviewer_id: z
				.string()
				.nullable()
				.describe("The member asked to review it; null is anyone"),
			review_note: z.string().nullable(),
			hidden: z.boolean(),
			transfer_account_id: z
				.string()
				.nullable()
				.describe("The other account of a transfer"),
			transfer_transaction_id: z
				.string()
				.nullable()
				.describe("The transaction on the other side of a transfer"),
			scheduled_transaction_id: z.string().nullable(),
			import_id: z.string().nullable(),
			entry_kind: z
				.enum(ENTRY_KINDS)
				.describe(
					"`opening` and `adjustment` are an account's opening balance and reconciliation adjustments",
				),
			tag_ids: tagIds,
			splits: z
				.array(apiV1TransactionSplitSchema)
				.describe("Empty unless the transaction is split"),
			...currencyFields,
		})
		.describe("A ledger transaction of a Budget"),
);

type ApiTransaction = z.input<typeof apiV1TransactionSchema>;
type Currency = Pick<ApiTransaction, "currency" | "minor_unit_exponent">;

function currencyOf(db: LedgerDb, budgetId: string): Currency {
	const row = new BudgetService(db).getById(budgetId);
	if (!row) throw new ApiV1Error(404, "not_found", "Budget not found");
	return {
		currency: row.currency,
		minor_unit_exponent: getMinorUnitExponent(row.currency),
	};
}

/** The account of each transfer's other side, by that side's id. */
function transferAccounts(
	db: LedgerDb,
	rows: readonly Ledger.TransactionDto[],
): Map<string, string> {
	const ids = [
		...new Set(rows.flatMap((row) => row.transferTransactionId ?? [])),
	];
	const accounts = new Map<string, string>();
	for (let start = 0; start < ids.length; start += 500) {
		for (const other of db
			.select({ id: transaction.id, accountId: transaction.accountId })
			.from(transaction)
			.where(inArray(transaction.id, ids.slice(start, start + 500)))
			.all()) {
			accounts.set(other.id, other.accountId);
		}
	}
	return accounts;
}

function toApiTransactions(
	db: LedgerDb,
	budgetId: string,
	rows: readonly Ledger.TransactionDto[],
): ApiTransaction[] {
	const currency = currencyOf(db, budgetId);
	const accounts = transferAccounts(db, rows);
	return rows.map((row) => ({
		id: row.id,
		account_id: row.accountId,
		date: row.date,
		amount: row.amount,
		payee_id: row.payeeId,
		payee_name: row.payeeName,
		category_id: row.categoryId,
		memo: row.memo,
		original_statement: row.originalStatement,
		cleared: row.cleared,
		reconciled: row.reconciled,
		review_status: row.reviewStatus,
		reviewer_id: row.reviewerId,
		review_note: row.reviewNote,
		hidden: row.isHidden,
		transfer_account_id: row.transferTransactionId
			? (accounts.get(row.transferTransactionId) ?? null)
			: null,
		transfer_transaction_id: row.transferTransactionId,
		scheduled_transaction_id: row.scheduledTransactionId,
		import_id: row.importId,
		entry_kind: row.entryKind,
		tag_ids: row.tags.map((tag) => tag.id),
		splits: row.splits.map((line) => ({
			id: line.id,
			category_id: line.categoryId,
			payee_id: line.payeeId,
			transfer_account_id: line.transferAccountId,
			transfer_transaction_id: line.transferTransactionId,
			amount: line.amount,
			memo: line.memo,
			tag_ids: line.tags.map((tag) => tag.id),
		})),
		...currency,
	}));
}

function toApiTransaction(
	db: LedgerDb,
	budgetId: string,
	row: Ledger.TransactionDto,
): ApiTransaction {
	return toApiTransactions(db, budgetId, [row])[0];
}

const splitLine = z.object({
	category_id: id.nullable().optional(),
	payee_id: id.nullable().optional(),
	transfer_account_id: id
		.nullable()
		.optional()
		.describe("Makes the line a transfer to this account"),
	amount: minor("The line's amount, signed like its transaction"),
	memo: z.string().nullable().optional(),
	tag_ids: tagIds.optional(),
});

const writableFields = {
	date: day,
	amount: minor("Negative for an outflow, positive for an inflow"),
	payee_id: id.nullable().describe("An existing Payee; null clears it"),
	payee_name: z
		.string()
		.describe(
			"A Payee by name, created if the Budget has none by that name. Ignored when `payee_id` is set",
		),
	category_id: id
		.nullable()
		.describe(
			"Leave out or null on a split or a transfer between Budget Accounts",
		),
	memo: z.string().nullable(),
	cleared: z.boolean(),
	review_status: z.enum(REVIEW_STATUSES),
	reviewer_id: id
		.nullable()
		.describe("An Owner or Editor asked to review it; null is anyone"),
	review_note: z.string().nullable(),
	hidden: z.boolean(),
	transfer_account_id: id
		.nullable()
		.describe(
			"Makes it a transfer: the other side is created in this account. Can't be combined with splits",
		),
	tag_ids: tagIds,
};

function toSplitDrafts(
	lines: readonly (z.output<typeof splitLine> & { id?: string })[] | undefined,
): Ledger.SplitDraft[] | undefined {
	return lines?.map((line) => ({
		id: line.id,
		categoryId: line.category_id ?? null,
		payeeId: line.payee_id,
		transferAccountId: line.transfer_account_id,
		amount: line.amount,
		memo: line.memo,
		tagIds: line.tag_ids,
	}));
}

const createBody = z.object({
	account_id: id,
	date: writableFields.date,
	amount: writableFields.amount,
	payee_id: writableFields.payee_id.optional(),
	payee_name: writableFields.payee_name.optional(),
	category_id: writableFields.category_id.optional(),
	memo: writableFields.memo.optional(),
	original_statement: z
		.string()
		.nullable()
		.optional()
		.describe("The bank's raw description. Can't change once created"),
	cleared: writableFields.cleared.optional(),
	review_status: writableFields.review_status
		.optional()
		.describe(
			"Defaults to `needs_review`, which puts the transaction in the Review Queue",
		),
	reviewer_id: writableFields.reviewer_id.optional(),
	review_note: writableFields.review_note.optional(),
	hidden: writableFields.hidden.optional(),
	transfer_account_id: writableFields.transfer_account_id.optional(),
	tag_ids: writableFields.tag_ids.optional(),
	splits: z
		.array(splitLine)
		.optional()
		.describe(
			"Split lines. Their amounts must add up to `amount`, and the transaction itself takes no Category",
		),
	apply_rules: z
		.boolean()
		.optional()
		.describe(
			"Runs the Budget's Transaction Rules on it before saving. Defaults to false",
		),
});

const updateBody = z.object({
	account_id: id.optional(),
	date: writableFields.date.optional(),
	amount: writableFields.amount.optional(),
	payee_id: writableFields.payee_id.optional(),
	payee_name: writableFields.payee_name.optional(),
	category_id: writableFields.category_id.optional(),
	memo: writableFields.memo.optional(),
	cleared: writableFields.cleared.optional(),
	review_status: writableFields.review_status.optional(),
	reviewer_id: writableFields.reviewer_id.optional(),
	review_note: writableFields.review_note.optional(),
	hidden: writableFields.hidden.optional(),
	transfer_account_id: writableFields.transfer_account_id.optional(),
	tag_ids: writableFields.tag_ids.optional(),
	splits: z
		.array(
			splitLine.extend({
				id: id
					.optional()
					.describe("Keeps this existing line (and any transfer it makes)"),
			}),
		)
		.optional()
		.describe(
			"Replaces every split line. Send an empty array to stop splitting",
		),
	allow_reconciled_override: z
		.boolean()
		.optional()
		.describe("Required to change a reconciled transaction"),
});

const transactionIdParams = z.object({
	budgetId: z.string().min(1),
	transactionId: z.string().min(1),
});

const RECONCILED_MESSAGE =
	"This transaction is reconciled; pass allow_reconciled_override: true to change it anyway";

function refuseReconciled(rows: readonly (Ledger.TransactionDto | null)[]) {
	if (rows.some((row) => row?.reconciled)) {
		throw new ApiV1Error(409, "transaction_reconciled", RECONCILED_MESSAGE);
	}
}

export const listTransactions = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/transactions",
		operationId: "listTransactions",
		summary: "List transactions",
		description:
			"Newest first, unpaged. Supports Delta Sync with `since_revision`: editing a split line or a Tag counts as a change to its transaction. Filters apply to each row as it is now, and `deleted_ids` lists every transaction deleted after the cursor whatever the filters.",
		tag: "Transactions",
		access: "read",
		query: z
			.object({
				account_id: id.optional().describe("Only this account's transactions"),
				category_id: id
					.optional()
					.describe(
						"Only transactions in this Category, or with a split line in it",
					),
				start_date: day.optional().describe("Only on or after this day"),
				end_date: day.optional().describe("Only on or before this day"),
				review_status: z
					.enum(REVIEW_STATUSES)
					.optional()
					.describe("`needs_review` lists the Review Queue"),
				...deltaSyncQuery,
			})
			.refine(
				(query) =>
					!query.start_date ||
					!query.end_date ||
					query.start_date <= query.end_date,
				{ path: ["end_date"], message: "must not be before start_date" },
			),
		response: deltaSyncEnvelope(apiV1TransactionSchema),
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"transaction",
			query.since_revision,
		);
		const rows = new TransactionService(db).listForDeltaSync(budget.id, {
			accountId: query.account_id,
			categoryId: query.category_id,
			startDate: query.start_date,
			endDate: query.end_date,
			reviewStatus: query.review_status,
			changedAfterRevision: query.since_revision,
		});
		return {
			data: toApiTransactions(db, budget.id, rows),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const getTransaction = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/transactions/{transactionId}",
		operationId: "getTransaction",
		summary: "Get a transaction",
		tag: "Transactions",
		access: "read",
		params: transactionIdParams,
		response: dataEnvelope(apiV1TransactionSchema),
		errors: { 404: "The transaction doesn't exist in this Budget" },
	},
	({ db, budget, params }) => ({
		data: toApiTransaction(
			db,
			budget.id,
			new TransactionService(db).getById(budget.id, params.transactionId),
		),
	}),
);

export const createTransaction = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/transactions",
		operationId: "createTransaction",
		summary: "Create a transaction",
		description:
			"Creates one transaction, a split, or both sides of a transfer. It lands in the Review Queue (`needs_review`) unless `review_status` is `reviewed`. Transaction Rules run only with `apply_rules: true`.",
		tag: "Transactions",
		access: "write",
		successStatus: 201,
		body: createBody,
		response: dataEnvelope(apiV1TransactionSchema),
		errors: {
			404: "An account, Category, Payee, Tag or reviewer doesn't exist in this Budget",
			422: "The transaction breaks a ledger rule, such as a transfer that needs a Category",
		},
	},
	({ db, budget, body }) => {
		const draft: Ledger.CreateTransactionInput = {
			accountId: body.account_id,
			date: body.date,
			amount: body.amount,
			payeeId: body.payee_id,
			payeeName: body.payee_name,
			categoryId: body.category_id,
			memo: body.memo,
			originalStatement: body.original_statement,
			cleared: body.cleared,
			reviewStatus: body.review_status ?? "needs_review",
			reviewerId: body.reviewer_id,
			reviewNote: body.review_note,
			isHidden: body.hidden,
			transferAccountId: body.transfer_account_id,
			tagIds: body.tag_ids,
			splits: toSplitDrafts(body.splits),
		};
		const created = body.apply_rules
			? createTransactionApplyingRules(db, budget.id, draft, budget.role)
			: new TransactionService(db).create(budget.id, draft, budget.role);
		return { data: toApiTransaction(db, budget.id, created) };
	},
);

export const updateTransaction = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/transactions/{transactionId}",
		operationId: "updateTransaction",
		summary: "Update a transaction",
		description:
			"Send only the fields to change. A reconciled transaction answers 409 `transaction_reconciled` unless `allow_reconciled_override` is true.",
		tag: "Transactions",
		access: "write",
		params: transactionIdParams,
		body: updateBody,
		response: dataEnvelope(apiV1TransactionSchema),
		errors: {
			404: "The transaction, or something it names, doesn't exist in this Budget",
			409: "The transaction is reconciled (`transaction_reconciled`), or the change conflicts with a linked transaction",
			422: "The change breaks a ledger rule",
		},
	},
	({ db, budget, params, body }) => {
		const service = new TransactionService(db);
		const current = service.getById(budget.id, params.transactionId);
		const allowReconciled = body.allow_reconciled_override === true;
		if (!allowReconciled) refuseReconciled([current]);
		const updated = service.update(
			budget.id,
			params.transactionId,
			{
				accountId: body.account_id,
				date: body.date,
				amount: body.amount,
				payeeId: body.payee_id,
				payeeName: body.payee_name,
				categoryId: body.category_id,
				memo: body.memo,
				cleared: body.cleared,
				reviewStatus: body.review_status,
				reviewerId: body.reviewer_id,
				reviewNote: body.review_note,
				isHidden: body.hidden,
				transferAccountId: body.transfer_account_id,
				tagIds: body.tag_ids,
				splits: toSplitDrafts(body.splits),
			},
			budget.role,
			{ allowReconciled },
		);
		return { data: toApiTransaction(db, budget.id, updated) };
	},
);

export const deleteTransaction = defineBudgetEndpoint(
	{
		method: "DELETE",
		path: "/budgets/{budgetId}/transactions/{transactionId}",
		operationId: "deleteTransaction",
		summary: "Delete a transaction",
		description:
			"Deleting either side of a transfer deletes both. A reconciled transaction, or a transfer whose other side is reconciled, answers 409 `transaction_reconciled` unless `allow_reconciled_override=true`.",
		tag: "Transactions",
		access: "write",
		params: transactionIdParams,
		query: z.object({
			allow_reconciled_override: z
				.enum(["true", "false"])
				.optional()
				.describe("`true` is required to delete a reconciled transaction"),
		}),
		response: dataEnvelope(
			z.object({ id: z.string().describe("The deleted transaction") }),
		),
		errors: {
			404: "The transaction doesn't exist in this Budget",
			409: "The transaction is reconciled (`transaction_reconciled`), or it is the transfer side of a split; delete the split line from its parent instead",
		},
	},
	({ db, budget, params, query }) => {
		const service = new TransactionService(db);
		const allowReconciled = query.allow_reconciled_override === "true";
		if (!allowReconciled) {
			const current = service.getById(budget.id, params.transactionId);
			const other = current.transferTransactionId
				? service.getById(budget.id, current.transferTransactionId)
				: null;
			refuseReconciled([current, other]);
		}
		service.delete(
			budget.id,
			params.transactionId,
			budget.role,
			{},
			{ allowReconciled },
		);
		return { data: { id: params.transactionId } };
	},
);
