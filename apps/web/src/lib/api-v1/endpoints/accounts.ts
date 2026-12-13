import { z } from "zod";
import {
	ACCOUNT_BALANCE_SNAPSHOT_SOURCES,
	ACCOUNT_TYPES,
} from "@/lib/contracts/common";
import { getMinorUnitExponent } from "@/lib/currency";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import type { LedgerDb } from "@/lib/services/payee-service";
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
const day = z.iso.date().describe("A calendar day, YYYY-MM-DD");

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
			working_balance: minor("Sum of every transaction"),
			cleared_balance: minor("Sum of cleared transactions"),
			uncleared_balance: minor("Sum of uncleared transactions"),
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

function currencyOf(db: LedgerDb, budgetId: string) {
	const row = new BudgetService(db).getById(budgetId);
	if (!row) throw new ApiV1Error(404, "not_found", "Budget not found");
	return {
		currency: row.currency,
		minor_unit_exponent: getMinorUnitExponent(row.currency),
	};
}

function toApiAccount(
	account: ReturnType<AccountService["getById"]>,
	currency: ReturnType<typeof currencyOf>,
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
			"Whether it counts toward the budget. Defaults to true; tracking account types must be off-budget",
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
			"Supports Delta Sync with `since_revision`. Balances are computed, not stored, so a transaction that only moves a balance doesn't make its account reappear; read transactions for those changes.",
		tag: "Accounts",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1AccountSchema),
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"financial_account",
			query.since_revision,
		);
		const currency = currencyOf(db, budget.id);
		return {
			data: new AccountService(db)
				.list(budget.id, query.since_revision)
				.map((account) => toApiAccount(account, currency)),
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
		tag: "Accounts",
		access: "write",
		successStatus: 201,
		body: z.object({
			name: accountFields.name,
			type: accountFields.type,
			on_budget: accountFields.on_budget.optional(),
			notes: accountFields.notes.optional(),
			opening_balance: minor(
				"The balance to open with, 0 if omitted",
			).optional(),
			opening_date: day
				.describe("Day of the opening balance. Defaults to today (UTC)")
				.optional(),
		}),
		response: dataEnvelope(apiV1AccountSchema),
		errors: {
			422: "A tracking account can't be on-budget",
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
		return { data: toApiAccount(account, currencyOf(db, budget.id)) };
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
		body: z.object({
			name: accountFields.name.optional(),
			type: accountFields.type.optional(),
			on_budget: accountFields.on_budget.optional(),
			closed: z.boolean().optional(),
			notes: accountFields.notes.optional(),
			sort_order: z.int().optional(),
		}),
		response: dataEnvelope(apiV1AccountSchema),
		errors: {
			404: "The account doesn't exist in this Budget",
			409: "The type or on-budget status can't change once the account has transactions",
			422: "A tracking account can't be on-budget",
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
		return { data: toApiAccount(account, currencyOf(db, budget.id)) };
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
				...currencyOf(db, budget.id),
			},
		};
	},
);
