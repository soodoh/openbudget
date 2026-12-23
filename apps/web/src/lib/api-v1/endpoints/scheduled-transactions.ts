import { z } from "zod";
import {
	SCHEDULE_FREQUENCIES,
	SCHEDULE_STATUSES,
} from "@/lib/contracts/common";
import type {
	CreateScheduledInput,
	ScheduledSplitDraft,
	ScheduledTransactionDto,
	UpdateScheduledInput,
} from "@/lib/contracts/planning";
import type { LedgerDb } from "@/lib/services/payee-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import {
	changesSomething,
	dataEnvelope,
	defineBudgetEndpoint,
} from "../endpoint";
import {
	budgetCurrency,
	currencyFields,
	calendarDay as day,
	minorAmount as minor,
} from "../schemas";
import { splitLine } from "./transactions";

const id = z.string().min(1);
const tagIds = z.array(id).describe("Ids of the Tags on it");

export const apiV1ScheduledTransactionSplitSchema = apiV1Component(
	"ScheduledTransactionSplit",
	z
		.object({
			id: z.string(),
			category_id: z.string().nullable(),
			payee_id: z.string().nullable(),
			transfer_account_id: z
				.string()
				.nullable()
				.describe("Set when the line is a transfer to another account"),
			amount: minor("The line's amount, signed like its schedule"),
			memo: z.string().nullable(),
			tag_ids: tagIds,
		})
		.describe("One line of a split Scheduled Transaction"),
);

export const apiV1ScheduledTransactionSchema = apiV1Component(
	"ScheduledTransaction",
	z
		.object({
			id: z.string(),
			account_id: z.string(),
			transfer_account_id: z
				.string()
				.nullable()
				.describe("The other account when it makes a transfer"),
			frequency: z.enum(SCHEDULE_FREQUENCIES),
			interval_days: z
				.int()
				.nullable()
				.describe("Days between occurrences; set for `custom_days`"),
			next_date: z.string().describe("The next occurrence, YYYY-MM-DD"),
			end_date: z
				.string()
				.nullable()
				.describe("The last day it may occur, YYYY-MM-DD"),
			anchor_day: z
				.int()
				.describe(
					"The day of month a monthly or longer schedule keeps, even where a short month clamps its date",
				),
			auto_post: z
				.boolean()
				.describe(
					"Posts each due occurrence to the ledger itself, into the Review Queue",
				),
			status: z.enum(SCHEDULE_STATUSES),
			amount: minor("Negative for an outflow, positive for an inflow"),
			payee_id: z.string().nullable(),
			payee_name: z.string().nullable(),
			category_id: z
				.string()
				.nullable()
				.describe("Always null on a split; the lines carry the Categories"),
			memo: z.string().nullable(),
			tag_ids: tagIds,
			splits: z
				.array(apiV1ScheduledTransactionSplitSchema)
				.describe("Empty unless the schedule is split"),
			...currencyFields,
		})
		.describe("A Scheduled Transaction of a Budget"),
);

type ApiScheduledTransaction = z.input<typeof apiV1ScheduledTransactionSchema>;

function toApiScheduledTransactions(
	db: LedgerDb,
	budgetId: string,
	rows: readonly ScheduledTransactionDto[],
): ApiScheduledTransaction[] {
	const currency = budgetCurrency(db, budgetId);
	return rows.map((row) => ({
		id: row.id,
		account_id: row.accountId,
		transfer_account_id: row.transferAccountId,
		frequency: row.frequency,
		interval_days: row.intervalDays,
		next_date: row.nextDate,
		end_date: row.endDate,
		anchor_day: row.anchorDay,
		auto_post: row.autoPost,
		status: row.status,
		amount: row.amount,
		payee_id: row.payeeId,
		payee_name: row.payeeName,
		category_id: row.categoryId,
		memo: row.memo,
		tag_ids: row.tags.map((tag) => tag.id),
		splits: row.splits.map((line) => ({
			id: line.id,
			category_id: line.categoryId,
			payee_id: line.payeeId,
			transfer_account_id: line.transferAccountId,
			amount: line.amount,
			memo: line.memo,
			tag_ids: line.tags.map((tag) => tag.id),
		})),
		...currency,
	}));
}

function toApiScheduledTransaction(
	db: LedgerDb,
	budgetId: string,
	row: ScheduledTransactionDto,
): ApiScheduledTransaction {
	return toApiScheduledTransactions(db, budgetId, [row])[0];
}

function toSplitDrafts(
	lines: readonly z.output<typeof splitLine>[] | undefined,
): ScheduledSplitDraft[] | undefined {
	return lines?.map((line) => ({
		categoryId: line.category_id,
		payeeId: line.payee_id,
		transferAccountId: line.transfer_account_id,
		amount: line.amount,
		memo: line.memo,
		tagIds: line.tag_ids,
	}));
}

const writableFields = {
	account_id: id,
	transfer_account_id: id
		.nullable()
		.describe(
			"Makes it a transfer: each occurrence moves money to this account. Can't be combined with splits",
		),
	frequency: z.enum(SCHEDULE_FREQUENCIES),
	interval_days: z
		.int()
		.positive()
		.nullable()
		.describe("Days between occurrences; required for `custom_days`"),
	next_date: day.describe("The next occurrence"),
	end_date: day
		.nullable()
		.describe("The last day it may occur; must not be before `next_date`"),
	auto_post: z
		.boolean()
		.describe("Posts each due occurrence itself. Defaults to true on create"),
	status: z.enum(SCHEDULE_STATUSES).describe("Defaults to `active` on create"),
	amount: minor("Negative for an outflow, positive for an inflow"),
	payee_id: id.nullable().describe("An existing Payee; null clears it"),
	category_id: id
		.nullable()
		.describe(
			"Leave out or null on a split or a transfer between Budget Accounts",
		),
	memo: z.string().nullable(),
	tag_ids: tagIds,
	splits: z
		.array(splitLine)
		.describe(
			"Split lines. Their amounts must add up to `amount`, and the schedule itself takes no Category or transfer. On update, replaces every line; send an empty array to stop splitting",
		),
};

const createBody = z.object({
	account_id: writableFields.account_id,
	frequency: writableFields.frequency,
	next_date: writableFields.next_date,
	amount: writableFields.amount,
	transfer_account_id: writableFields.transfer_account_id.optional(),
	interval_days: writableFields.interval_days.optional(),
	end_date: writableFields.end_date.optional(),
	auto_post: writableFields.auto_post.optional(),
	status: writableFields.status.optional(),
	payee_id: writableFields.payee_id.optional(),
	category_id: writableFields.category_id.optional(),
	memo: writableFields.memo.optional(),
	tag_ids: writableFields.tag_ids.optional(),
	splits: writableFields.splits.optional(),
});

const updateBody = z
	.object(writableFields)
	.partial()
	.extend({
		expected_next_date: day
			.optional()
			.describe(
				"The `next_date` you last read. Required with `next_date`, so a change that raced yours answers 409 instead of being overwritten",
			),
	})
	.refine(...changesSomething())
	.refine(
		({ next_date, expected_next_date }) =>
			(next_date === undefined) === (expected_next_date === undefined),
		{
			path: ["expected_next_date"],
			message:
				"Send both next_date and expected_next_date when changing the next occurrence",
		},
	);

const scheduleIdParams = z.object({
	budgetId: z.string().min(1),
	scheduledTransactionId: z.string().min(1),
});

export const listScheduledTransactions = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/scheduled-transactions",
		operationId: "listScheduledTransactions",
		summary: "List Scheduled Transactions",
		description:
			"Soonest `next_date` first, unpaged. Supports Delta Sync with `since_revision`: editing a split line or a Tag counts as a change to its Scheduled Transaction. A due `auto_post` occurrence is posted by the server's scheduled tick, which moves `next_date` and so shows up as a change.",
		tag: "Scheduled Transactions",
		access: "read",
		query: z.object({ ...deltaSyncQuery }),
		response: deltaSyncEnvelope(apiV1ScheduledTransactionSchema),
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"scheduled_transaction",
			query.since_revision,
		);
		const rows = new ScheduledTransactionService(db).list(
			budget.id,
			query.since_revision,
		);
		return {
			data: toApiScheduledTransactions(db, budget.id, rows),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const getScheduledTransaction = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/scheduled-transactions/{scheduledTransactionId}",
		operationId: "getScheduledTransaction",
		summary: "Get a Scheduled Transaction",
		tag: "Scheduled Transactions",
		access: "read",
		params: scheduleIdParams,
		response: dataEnvelope(apiV1ScheduledTransactionSchema),
		errors: { 404: "The Scheduled Transaction doesn't exist in this Budget" },
	},
	({ db, budget, params }) => ({
		data: toApiScheduledTransaction(
			db,
			budget.id,
			new ScheduledTransactionService(db).getById(
				budget.id,
				params.scheduledTransactionId,
			),
		),
	}),
);

export const createScheduledTransaction = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/scheduled-transactions",
		operationId: "createScheduledTransaction",
		summary: "Create a Scheduled Transaction",
		description:
			"Creates a Scheduled Transaction, a split one, or one that makes a transfer, using the same `splits` and `transfer_account_id` shapes as a transaction. With `auto_post` (the default) the server's scheduled tick posts each due occurrence into the Review Queue. A breach of a schedule rule, such as split lines that don't add up to `amount`, answers 400; a transfer between a Budget Account and a Tracking Account that needs a Category answers 422.",
		tag: "Scheduled Transactions",
		access: "write",
		successStatus: 201,
		body: createBody,
		response: dataEnvelope(apiV1ScheduledTransactionSchema),
		errors: {
			404: "An account, Category, Payee or Tag doesn't exist in this Budget",
			422: "The schedule breaks a ledger rule, such as a transfer that needs a Category",
		},
	},
	({ db, budget, body }) => {
		const input: CreateScheduledInput = {
			accountId: body.account_id,
			transferAccountId: body.transfer_account_id,
			frequency: body.frequency,
			intervalDays: body.interval_days,
			nextDate: body.next_date,
			endDate: body.end_date,
			autoPost: body.auto_post,
			status: body.status,
			amount: body.amount,
			payeeId: body.payee_id,
			categoryId: body.category_id,
			memo: body.memo,
			tagIds: body.tag_ids,
			splits: toSplitDrafts(body.splits),
		};
		const created = new ScheduledTransactionService(db).create(
			budget.id,
			input,
			budget.role,
		);
		return { data: toApiScheduledTransaction(db, budget.id, created) };
	},
);

export const updateScheduledTransaction = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/scheduled-transactions/{scheduledTransactionId}",
		operationId: "updateScheduledTransaction",
		summary: "Update a Scheduled Transaction",
		description:
			"Send only the fields to change. Changing `next_date` needs `expected_next_date`, the value you last read; if the schedule has moved since, it answers 409 `conflict`. Setting `status` to `active` on a paused or ended schedule without `next_date` moves `next_date` past occurrences already posted, skipped or linked, and answers 409 `conflict` when none is left before `end_date`. A breach of a schedule rule answers 400; a transfer between a Budget Account and a Tracking Account that needs a Category answers 422.",
		tag: "Scheduled Transactions",
		access: "write",
		params: scheduleIdParams,
		body: updateBody,
		response: dataEnvelope(apiV1ScheduledTransactionSchema),
		errors: {
			404: "The Scheduled Transaction, or something it names, doesn't exist in this Budget",
			409: "`expected_next_date` is not the schedule's current `next_date`, or resuming found no occurrence left",
			422: "The change breaks a ledger rule, such as a transfer that needs a Category",
		},
	},
	({ db, budget, params, body }) => {
		const input: UpdateScheduledInput = {
			accountId: body.account_id,
			transferAccountId: body.transfer_account_id,
			frequency: body.frequency,
			intervalDays: body.interval_days,
			nextDate: body.next_date,
			expectedNextDate: body.expected_next_date,
			endDate: body.end_date,
			autoPost: body.auto_post,
			status: body.status,
			amount: body.amount,
			payeeId: body.payee_id,
			categoryId: body.category_id,
			memo: body.memo,
			tagIds: body.tag_ids,
			splits: toSplitDrafts(body.splits),
		};
		const updated = new ScheduledTransactionService(db).update(
			budget.id,
			params.scheduledTransactionId,
			input,
			budget.role,
		);
		return { data: toApiScheduledTransaction(db, budget.id, updated) };
	},
);

export const deleteScheduledTransaction = defineBudgetEndpoint(
	{
		method: "DELETE",
		path: "/budgets/{budgetId}/scheduled-transactions/{scheduledTransactionId}",
		operationId: "deleteScheduledTransaction",
		summary: "Delete a Scheduled Transaction",
		description:
			"Transactions it already posted stay in the ledger. Its id then appears in `deleted_ids` of the list for a `since_revision` before the delete.",
		tag: "Scheduled Transactions",
		access: "write",
		params: scheduleIdParams,
		response: dataEnvelope(
			z.object({
				id: z.string().describe("The deleted Scheduled Transaction"),
			}),
		),
		errors: { 404: "The Scheduled Transaction doesn't exist in this Budget" },
	},
	({ db, budget, params }) => {
		new ScheduledTransactionService(db).delete(
			budget.id,
			params.scheduledTransactionId,
			budget.role,
		);
		return { data: { id: params.scheduledTransactionId } };
	},
);
