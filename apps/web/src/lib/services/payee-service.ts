import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { z } from "zod";
import type * as schema from "@/db/schema";
import { budget, category, categoryGroup, payee } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type {
	PayeeReferenceCounts,
	PayeeSummary,
	UpdateTransactionInput,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { getPayeeReferenceCounts } from "@/lib/services/payee-references";

export type LedgerDb = BunSQLiteDatabase<typeof schema>;
export type DbExecutor =
	| LedgerDb
	| Parameters<Parameters<LedgerDb["transaction"]>[0]>[0];

export class ServiceError extends Error {
	constructor(
		readonly status: 400 | 403 | 404 | 409 | 413 | 422,
		message: string,
	) {
		super(message);
		this.name = "ServiceError";
	}
}

export function ledgerInput<T>(schema: z.ZodType<T>, value: unknown): T {
	const result = schema.safeParse(value);
	if (result.success) return result.data;
	const issue = result.error.issues[0];
	throw new ServiceError(
		400,
		`${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`,
	);
}

export function requireWriteRole(
	actorRole: BudgetRole,
	message = "Forbidden",
	createError: (msg: string) => Error = (msg) => new ServiceError(403, msg),
): void {
	if (actorRole !== "owner" && actorRole !== "editor") {
		throw createError(message);
	}
}

export function normalizeOptionalText(
	value: string | null | undefined,
): string | null | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

export function requireBudget(db: DbExecutor, budgetId: string) {
	const row = db
		.select({ id: budget.id, mode: budget.mode, timezone: budget.timezone })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (!row) {
		throw new ServiceError(404, "Budget not found");
	}
	return row;
}

export function requireCategories(
	db: DbExecutor,
	budgetId: string,
	ids: (string | null)[],
) {
	const distinct = [...new Set(ids.filter((id) => id !== null))];
	if (
		distinct.length &&
		db
			.select({ id: category.id })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(
				and(
					eq(categoryGroup.budgetId, budgetId),
					inArray(category.id, distinct),
				),
			)
			.all().length !== distinct.length
	) {
		throw new ServiceError(404, "Category not found");
	}
}

// Ledger handlers share error mapping and reject malformed JSON before calling services.
export async function ledgerResponse(
	action: () => unknown,
	status = 200,
): Promise<Response> {
	try {
		return Response.json(await action(), { status });
	} catch (error) {
		if (error instanceof Response) return error;
		if (error instanceof ServiceError)
			return Response.json({ error: error.message }, { status: error.status });
		throw error;
	}
}

export async function readLedgerJson(request: Request): Promise<unknown> {
	try {
		return await request.json();
	} catch {
		throw new ServiceError(400, "Invalid JSON body");
	}
}

const summary = {
	id: payee.id,
	budgetId: payee.budgetId,
	name: payee.name,
	autoCategoryId: payee.autoCategoryId,
};
const payeeInput = z.object({
	name: z.string().trim().min(1),
	autoCategoryId: z.string().min(1).nullable().optional(),
});
export type CreatePayeeInput = z.input<typeof payeeInput>;
export type UpdatePayeeInput = Partial<CreatePayeeInput>;

function foldPayeeName(name: string) {
	return name.trim().toLocaleLowerCase();
}

export class PayeeService {
	constructor(private readonly db: DbExecutor) {}

	list(budgetId: string, search?: string): PayeeSummary[] {
		const term = search === undefined ? "" : foldPayeeName(search);
		const rows = this.db
			.select(summary)
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.orderBy(sql`lower(${payee.name})`, payee.name, payee.id)
			.all();
		return term
			? rows.filter(({ name }) => foldPayeeName(name).includes(term))
			: rows;
	}

	referenceCounts(
		budgetId: string,
		payeeIds?: readonly string[],
	): Map<string, PayeeReferenceCounts> {
		return getPayeeReferenceCounts(this.db, budgetId, payeeIds);
	}

	getById(budgetId: string, payeeId: string): PayeeSummary {
		const row = this.db
			.select(summary)
			.from(payee)
			.where(this.scope(budgetId, payeeId))
			.get();
		if (!row) throw new ServiceError(404, "Payee not found");
		return row;
	}

	create(budgetId: string, draft: CreatePayeeInput): PayeeSummary {
		const { name, autoCategoryId } = ledgerInput(payeeInput, draft);
		return this.findOrCreateByName(budgetId, name, autoCategoryId);
	}

	findOrCreateByName(
		budgetId: string,
		name: string,
		autoCategoryId?: string | null,
	): PayeeSummary {
		const input = ledgerInput(payeeInput, { name, autoCategoryId });
		return this.db.transaction((tx) => {
			requireCategories(tx, budgetId, [input.autoCategoryId ?? null]);
			const foldedName = foldPayeeName(input.name);
			const existing = tx
				.select(summary)
				.from(payee)
				.where(eq(payee.budgetId, budgetId))
				.orderBy(payee.id)
				.all()
				.find(({ name }) => foldPayeeName(name) === foldedName);
			if (existing) return existing;
			requireBudget(tx, budgetId);
			return tx
				.insert(payee)
				.values({ ...input, id: generateId(), budgetId })
				.returning(summary)
				.all()[0];
		});
	}

	update(
		budgetId: string,
		payeeId: string,
		draft: UpdatePayeeInput,
	): PayeeSummary {
		const input = ledgerInput(payeeInput.partial(), draft);
		return this.db.transaction((tx) => {
			requireCategories(tx, budgetId, [input.autoCategoryId ?? null]);
			const row = tx
				.update(payee)
				.set({ ...input, updatedAt: new Date() })
				.where(this.scope(budgetId, payeeId))
				.returning(summary)
				.get();
			if (!row) throw new ServiceError(404, "Payee not found");
			return row;
		});
	}

	delete(budgetId: string, payeeId: string): void {
		if (
			!this.db
				.delete(payee)
				.where(this.scope(budgetId, payeeId))
				.returning({ id: payee.id })
				.get()
		) {
			throw new ServiceError(404, "Payee not found");
		}
	}

	resolveTransactionPayee(
		budgetId: string,
		{
			payeeId,
			payeeName,
		}: Pick<UpdateTransactionInput, "payeeId" | "payeeName">,
	) {
		if (payeeId) return this.getById(budgetId, payeeId).id;
		if (payeeName?.trim())
			return this.findOrCreateByName(budgetId, payeeName).id;
		return payeeId === undefined && payeeName === undefined ? undefined : null;
	}

	learnCategory(budgetId: string, payeeId: string, categoryId: string) {
		requireCategories(this.db, budgetId, [categoryId]);
		this.db
			.update(payee)
			.set({ autoCategoryId: categoryId })
			.where(and(this.scope(budgetId, payeeId), isNull(payee.autoCategoryId)))
			.run();
	}

	private scope(budgetId: string, payeeId: string) {
		return and(eq(payee.budgetId, budgetId), eq(payee.id, payeeId));
	}
}
