import { z } from "zod";
import { ENTRY_KINDS, REVIEW_STATUSES } from "@/lib/contracts/common";
import type * as Ledger from "@/lib/contracts/ledger";
import {
	type LedgerDb,
	ReconciledTransactionError,
} from "@/lib/services/payee-service";
import {
	ingestTransactionBatch,
	MAX_TRANSACTION_BATCH_ITEMS,
	type TransactionBatchItem,
} from "@/lib/services/transaction-batch-ingestion";
import { TransactionService } from "@/lib/services/transaction-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import {
	type ApiV1BudgetAccess,
	ApiV1Error,
	changesSomething,
	dataEnvelope,
	defineBudgetEndpoint,
	SERVICE_ERROR_CODES,
} from "../endpoint";
import { withoutSchemaHeader } from "../openapi";
import {
	budgetCurrency,
	currencyFields,
	calendarDay as day,
	minorAmount as minor,
} from "../schemas";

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
			scheduled_transaction_id: z
				.string()
				.nullable()
				.describe(
					"The scheduled transaction that posted this one; null on the other side of a transfer it posted",
				),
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
function toApiTransactions(
	db: LedgerDb,
	budgetId: string,
	rows: readonly Ledger.TransactionDto[],
): ApiTransaction[] {
	const currency = budgetCurrency(db, budgetId);
	const accounts = new TransactionService(db).transferAccountIds(
		budgetId,
		rows,
	);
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

/** A split line in a create or update body; Scheduled Transactions reuse it. */
export const splitLine = z.object({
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

const optionalFields = z.object(writableFields).partial();

const createBody = optionalFields.extend({
	account_id: id,
	date: writableFields.date,
	amount: writableFields.amount,
	original_statement: z
		.string()
		.nullable()
		.optional()
		.describe("The bank's raw description. Can't change once created"),
	review_status: writableFields.review_status
		.optional()
		.describe(
			"Defaults to `needs_review`, which puts the transaction in the Review Queue",
		),
	splits: z
		.array(splitLine)
		.optional()
		.describe(
			"Split lines. Their amounts must add up to `amount`, and the transaction itself takes no Category",
		),
	import_id: z
		.string()
		.min(1)
		.max(255)
		.optional()
		.describe(
			"The sender's stable id for the transaction, such as a FinanceKit id. Sending it again for the same account is a duplicate, not a new transaction",
		),
	apply_rules: z
		.boolean()
		.optional()
		.describe(
			"Runs the Budget's Transaction Rules on it before saving; they never replace `splits` sent with it. Defaults to true with an `import_id`, false without",
		),
});

const batchBody = z
	.object({
		transactions: z
			.array(z.unknown())
			.meta({
				items: withoutSchemaHeader(
					z.toJSONSchema(createBody, {
						io: "input",
						unrepresentable: "throw",
					}),
				),
				maxItems: MAX_TRANSACTION_BATCH_ITEMS,
			})
			.describe(
				`Up to ${MAX_TRANSACTION_BATCH_ITEMS} transactions, each shaped like a single create. A longer batch is refused whole with 422 \`batch_too_large\``,
			),
	})
	.describe("A companion batch");

/** Reports a body matching neither shape against the one it looks like. */
function bodyShapeError(issue: z.core.$ZodRawIssue): string | undefined {
	if (issue.code !== "invalid_union") return undefined;
	const input = issue.input;
	const batch =
		typeof input === "object" && input !== null && "transactions" in input;
	const [first] = issue.errors[batch ? 0 : 1] ?? [];
	return first ? issueMessage(first) : undefined;
}

/** An issue's message, prefixed with the field it is about. */
function issueMessage(issue: { path: PropertyKey[]; message: string }): string {
	return issue.path.length
		? `${issue.path.map(String).join(".")}: ${issue.message}`
		: issue.message;
}

const createRequest = z.union([batchBody, createBody], {
	error: bodyShapeError,
});

export const apiV1TransactionBatchResultSchema = apiV1Component(
	"TransactionBatchResult",
	z
		.object({
			created: z.int().min(0).describe("Transactions created"),
			duplicates: z
				.int()
				.min(0)
				.describe(
					"Items skipped because their account already has their `import_id`",
				),
			errors: z
				.array(
					z.object({
						index: z.int().min(0).describe("The item's position in the batch"),
						import_id: z.string().nullable(),
						code: z.string().describe("Stable, machine-readable error code"),
						message: z.string(),
					}),
				)
				.describe(
					"Items refused, which created nothing; the rest still landed",
				),
		})
		.describe("What a companion batch created"),
);

type CreateBody = z.output<typeof createBody>;

function toIngestionItem(body: CreateBody): TransactionBatchItem {
	const importId = body.import_id ?? null;
	return {
		importId,
		applyRules: body.apply_rules ?? importId !== null,
		draft: {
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
		},
	};
}

type BatchError = z.input<
	typeof apiV1TransactionBatchResultSchema
>["errors"][number];

function ingestBatch(
	db: LedgerDb,
	budget: ApiV1BudgetAccess,
	rawItems: readonly unknown[],
): z.input<typeof apiV1TransactionBatchResultSchema> {
	if (rawItems.length > MAX_TRANSACTION_BATCH_ITEMS) {
		throw new ApiV1Error(
			422,
			"batch_too_large",
			`A batch holds at most ${MAX_TRANSACTION_BATCH_ITEMS} transactions; this one has ${rawItems.length}`,
		);
	}
	const errors: BatchError[] = [];
	const valid: { index: number; item: TransactionBatchItem }[] = [];
	rawItems.forEach((raw, index) => {
		const parsed = createBody.safeParse(raw);
		if (parsed.success) {
			valid.push({ index, item: toIngestionItem(parsed.data) });
			return;
		}
		const [issue] = parsed.error.issues;
		const importId =
			typeof raw === "object" && raw !== null && "import_id" in raw
				? raw.import_id
				: null;
		errors.push({
			index,
			import_id: typeof importId === "string" ? importId : null,
			code: "invalid_request",
			message: issueMessage(issue),
		});
	});
	const outcomes = ingestTransactionBatch(
		db,
		budget.id,
		valid.map(({ item }) => item),
		budget.role,
	);
	let created = 0;
	let duplicates = 0;
	outcomes.forEach((outcome, position) => {
		if (outcome.status === "created") created += 1;
		else if (outcome.status === "duplicate") duplicates += 1;
		else {
			const { index, item } = valid[position];
			errors.push({
				index,
				import_id: item.importId,
				code: SERVICE_ERROR_CODES[outcome.error.status],
				message: outcome.error.message,
			});
		}
	});
	errors.sort((a, b) => a.index - b.index);
	return { created, duplicates, errors };
}

const updateBody = optionalFields
	.extend({
		account_id: id.optional().describe("Moves it to this account"),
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
			.describe(
				"Required to change a reconciled transaction. Unclearing it or moving it to another account also unreconciles it",
			),
	})
	.refine(...changesSomething("allow_reconciled_override"));

const transactionIdParams = z.object({
	budgetId: z.string().min(1),
	transactionId: z.string().min(1),
});

/** Answers the service's reconciled refusal as `409 transaction_reconciled`. */
function reconciledLock<T>(write: () => T): T {
	try {
		return write();
	} catch (error) {
		if (!(error instanceof ReconciledTransactionError)) throw error;
		throw new ApiV1Error(
			409,
			"transaction_reconciled",
			`${error.message}. Pass allow_reconciled_override to change it anyway`,
		);
	}
}

function reconciledPolicy(override: boolean) {
	return { reconciled: override ? "override" : "refuse" } as const;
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
		summary: "Create a transaction, or a companion batch",
		description: [
			"Send one transaction to create it, a split, or both sides of a transfer; the response is the created transaction. Send `{ transactions: [...] }` to ingest a companion batch of up to " +
				`${MAX_TRANSACTION_BATCH_ITEMS} items; the response counts what was created, the duplicates skipped, and the items refused by their index. Duplicates and refused items never stop the rest of the batch.`,
			"A transaction lands in the Review Queue (`needs_review`) unless `review_status` is `reviewed`. An `import_id` is unique per account: a single create sending one its account already has answers 409 `duplicate_import_id`. Transaction Rules run by default only on items with an `import_id`.",
		].join("\n\n"),
		tag: "Transactions",
		access: "write",
		successStatus: 201,
		body: createRequest,
		response: z.union([
			dataEnvelope(apiV1TransactionSchema),
			apiV1TransactionBatchResultSchema,
		]),
		errors: {
			404: "An account, Category, Payee, Tag or reviewer doesn't exist in this Budget",
			409: "The account already has this `import_id` (`duplicate_import_id`)",
			422: `The transaction breaks a ledger rule, such as a transfer that needs a Category, or the batch has more than ${MAX_TRANSACTION_BATCH_ITEMS} items (\`batch_too_large\`)`,
		},
	},
	({ db, budget, body }) => {
		if ("transactions" in body) {
			return ingestBatch(db, budget, body.transactions);
		}
		const item = toIngestionItem(body);
		const [outcome] = ingestTransactionBatch(
			db,
			budget.id,
			[item],
			budget.role,
		);
		if (outcome.status === "failed") throw outcome.error;
		if (outcome.status === "duplicate") {
			throw new ApiV1Error(
				409,
				"duplicate_import_id",
				"This account already has a transaction with this import_id",
				undefined,
				{ transaction_id: outcome.transactionId },
			);
		}
		return {
			data: toApiTransaction(
				db,
				budget.id,
				new TransactionService(db).getById(budget.id, outcome.transactionId),
			),
		};
	},
);

export const updateTransaction = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/transactions/{transactionId}",
		operationId: "updateTransaction",
		summary: "Update a transaction",
		description:
			"Send only the fields to change. A reconciled transaction, or one whose transfer or split-transfer link is reconciled, answers 409 `transaction_reconciled` unless `allow_reconciled_override` is true.",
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
		const updated = reconciledLock(() =>
			new TransactionService(db).update(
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
				reconciledPolicy(body.allow_reconciled_override === true),
			),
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
			"Deleting either side of a transfer deletes both. A reconciled transaction, or one whose transfer or split-transfer link is reconciled, answers 409 `transaction_reconciled` unless `allow_reconciled_override=true`.",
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
		reconciledLock(() =>
			new TransactionService(db).delete(
				budget.id,
				params.transactionId,
				budget.role,
				{},
				reconciledPolicy(query.allow_reconciled_override === "true"),
			),
		);
		return { data: { id: params.transactionId } };
	},
);
