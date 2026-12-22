import { z } from "zod";
import {
	ACCOUNT_BALANCE_SNAPSHOT_SOURCES,
	ACCOUNT_TYPES,
} from "@/lib/contracts/common";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { AccountService } from "@/lib/services/account-service";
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
	calendarDay,
	currencyFields,
	minorAmount,
} from "../schemas";

const minor = minorAmount;
const day = calendarDay;

export const apiV1AccountSchema = apiV1Component(
	"Account",
	z
		.object({
			id: z.string(),
			name: z.string(),
			type: z.enum(ACCOUNT_TYPES),
			on_budget: z.boolean(),
			closed: z.boolean(),
			notes: z.string().nullable(),
			sort_order: z.int(),
			working_balance: minor(
				"Sum of every transaction; for an Investment Account valued from Holdings, the live holdings value plus cash settlement",
			),
			cleared_balance: minor(
				"Sum of cleared transactions; equals working_balance for an Investment Account valued from Holdings",
			),
			uncleared_balance: minor(
				"Sum of uncleared transactions; 0 for an Investment Account valued from Holdings",
			),
			linked_category_id: z
				.string()
				.nullable()
				.describe("The credit card payment Category linked to the account"),
			...currencyFields,
		})
		.describe("A financial account of a Budget"),
);

export const apiV1BalanceSnapshotSchema = apiV1Component(
	"AccountBalanceSnapshot",
	z
		.object({
			id: z.string(),
			account_id: z.string(),
			date: day,
			balance: minor("The account's balance on `date`"),
			source: z.enum(ACCOUNT_BALANCE_SNAPSHOT_SOURCES),
			created_at: z.iso.datetime(),
			updated_at: z.iso.datetime(),
			...currencyFields,
		})
		.describe("An account's recorded balance on one day"),
);

function toApiAccount(
	account: ReturnType<AccountService["getById"]>,
	currency: ReturnType<typeof budgetCurrency>,
): z.input<typeof apiV1AccountSchema> {
	return {
		id: account.id,
		name: account.name,
		type: account.type,
		on_budget: account.onBudget,
		closed: account.closed,
		notes: account.notes,
		sort_order: account.sortOrder,
		working_balance: account.workingBalance,
		cleared_balance: account.clearedBalance,
		uncleared_balance: account.unclearedBalance,
		linked_category_id: account.linkedCategoryId,
		...currency,
	};
}

const accountFields = {
	name: z.string().describe("Display name"),
	type: z.enum(ACCOUNT_TYPES),
	on_budget: z
		.boolean()
		.describe(
			"Whether it counts toward the budget. Defaults to true for budget account types; tracking, investment and loan account types must be off-budget and default to false",
		),
	notes: z.string().nullable(),
};

const accountIdParams = z.object({
	budgetId: z.string().min(1),
	accountId: z.string().min(1),
});

export const listAccounts = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/accounts",
		operationId: "listAccounts",
		summary: "List accounts",
		description:
			"Supports Delta Sync with `since_revision`. Balances are computed, not stored, so a transaction that only moves a balance doesn't make its account reappear; read transactions for those changes. Changing an Investment Account's Holdings, cash settlement or valuation mode does, since its balance is the Holdings valuation; a new market price or FX rate doesn't.",
		tag: "Accounts",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1AccountSchema),
		errors: DELTA_SYNC_ERRORS,
	},
	async ({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"financial_account",
			query.since_revision,
		);
		const currency = budgetCurrency(db, budget.id);
		return {
			data: (
				await new AccountService(db).loadAll(budget.id, query.since_revision)
			).map((account) => toApiAccount(account, currency)),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const createAccount = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/accounts",
		operationId: "createAccount",
		summary: "Create an account",
		description:
			"A loan account (`loan_*`) starts with a 0% APR, no minimum payment, no escrow or fees and payment due on the 1st. Those terms are edited in the app, not through this API.",
		tag: "Accounts",
		access: "write",
		successStatus: 201,
		body: z.object({
			name: accountFields.name,
			type: accountFields.type,
			on_budget: accountFields.on_budget.optional(),
			notes: accountFields.notes.optional(),
			opening_balance: minor(
				"The balance to open with, 0 if omitted. Negative for what a loan or other liability owes",
			).optional(),
			opening_date: day
				.describe("Day of the opening balance. Defaults to today (UTC)")
				.optional(),
		}),
		response: dataEnvelope(apiV1AccountSchema),
		errors: {
			422: "A tracking, investment or loan account can't be on-budget",
		},
	},
	({ db, budget, body }) => {
		const account = new AccountService(db).create(
			budget.id,
			{
				name: body.name,
				type: body.type,
				onBudget: body.on_budget,
				notes: body.notes,
				openingBalance: body.opening_balance,
				openingDate: body.opening_date,
			},
			budget.role,
		);
		return { data: toApiAccount(account, budgetCurrency(db, budget.id)) };
	},
);

export const updateAccount = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/accounts/{accountId}",
		operationId: "updateAccount",
		summary: "Update an account",
		description: "Send only the fields to change.",
		tag: "Accounts",
		access: "write",
		params: accountIdParams,
		body: z
			.object({
				name: accountFields.name.optional(),
				type: accountFields.type.optional(),
				on_budget: accountFields.on_budget.optional(),
				closed: z.boolean().optional(),
				notes: accountFields.notes.optional(),
				sort_order: z.int().optional(),
			})
			.refine(...changesSomething()),
		response: dataEnvelope(apiV1AccountSchema),
		errors: {
			404: "The account doesn't exist in this Budget",
			409: "The type or on-budget status can't change once the account has transactions",
			422: "A tracking, investment or loan account can't be on-budget",
		},
	},
	({ db, budget, params, body }) => {
		const account = new AccountService(db).update(
			budget.id,
			params.accountId,
			{
				name: body.name,
				type: body.type,
				onBudget: body.on_budget,
				closed: body.closed,
				notes: body.notes,
				sortOrder: body.sort_order,
			},
			budget.role,
		);
		return { data: toApiAccount(account, budgetCurrency(db, budget.id)) };
	},
);

export const upsertBalanceSnapshot = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/accounts/{accountId}/balance-snapshots",
		operationId: "upsertAccountBalanceSnapshot",
		summary: "Record an account balance snapshot",
		description:
			"Records the account's balance on a day, replacing any snapshot already recorded for that day, so it answers 200 either way.",
		tag: "Accounts",
		access: "write",
		params: accountIdParams,
		body: z.object({
			date: day,
			balance: minor("The account's balance on `date`"),
		}),
		response: dataEnvelope(apiV1BalanceSnapshotSchema),
		errors: { 404: "The account doesn't exist in this Budget" },
	},
	({ db, budget, params, body }) => {
		const snapshot = new AccountBalanceSnapshotService(db).upsert(
			budget.id,
			params.accountId,
			{ date: body.date, balance: body.balance, source: "manual" },
			budget.role,
		);
		return {
			data: {
				id: snapshot.id,
				account_id: snapshot.accountId,
				date: snapshot.date,
				balance: snapshot.balance,
				source: snapshot.source,
				created_at: snapshot.createdAt,
				updated_at: snapshot.updatedAt,
				...budgetCurrency(db, budget.id),
			},
		};
	},
);
