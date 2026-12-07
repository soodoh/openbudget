import {
	and,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	notExists,
	sql,
} from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { z } from "zod";
import type * as schema from "@/db/schema";
import {
	budget,
	category,
	categoryGroup,
	payee,
	transaction,
	transactionSplit,
} from "@/db/schema";
import {
	type BudgetRole,
	foldPayeeName,
	isSystemPayeeName,
	PAYEE_AUTO_CATEGORY_MODES,
} from "@/lib/contracts/common";
import {
	PAYEE_NAME_COLLISION,
	type PayeeListItem,
	type PayeeNameCollisionBody,
	type PayeeReferenceCounts,
	type PayeeSummary,
	type UpdateTransactionInput,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import {
	emptyPayeeReferenceCounts,
	getPayeeReferenceCounts,
} from "@/lib/services/payee-references";

export type LedgerDb = BunSQLiteDatabase<typeof schema>;
export type DbExecutor =
	| LedgerDb
	| Parameters<Parameters<LedgerDb["transaction"]>[0]>[0];

export class ServiceError extends Error {
	/** `details` are extra JSON fields for the error body, beside `error`. */
	constructor(
		readonly status: 400 | 403 | 404 | 409 | 413 | 422,
		message: string,
		readonly details?: Record<string, unknown>,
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
			return Response.json(
				{ ...error.details, error: error.message },
				{ status: error.status },
			);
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
	autoCategoryMode: payee.autoCategoryMode,
	isHidden: payee.isHidden,
};
const payeeInput = z.object({
	name: z.string().trim().min(1),
	autoCategoryId: z.string().min(1).nullable().optional(),
});
const payeeUpdateInput = payeeInput.partial().extend({
	autoCategoryMode: z.enum(PAYEE_AUTO_CATEGORY_MODES).optional(),
	isHidden: z.boolean().optional(),
});
export type CreatePayeeInput = z.input<typeof payeeInput>;
export type UpdatePayeeInput = z.input<typeof payeeUpdateInput>;

/** The Payee in the Budget whose name folds to the same value, if any. */
export function findPayeeNameCollision(
	db: DbExecutor,
	budgetId: string,
	name: string,
	exceptPayeeId?: string,
): PayeeSummary | undefined {
	const folded = foldPayeeName(name);
	return db
		.select(summary)
		.from(payee)
		.where(eq(payee.budgetId, budgetId))
		.orderBy(payee.id)
		.all()
		.find(
			(row) => row.id !== exceptPayeeId && foldPayeeName(row.name) === folded,
		);
}

// The ledger resolves system Payees by exact name, and every reader joins the
// name, so a rename is one UPDATE as long as names stay unique and unreserved.
function assertRenameAllowed(
	db: DbExecutor,
	existing: PayeeSummary,
	name: string,
): void {
	if (isSystemPayeeName(existing.name)) {
		throw new ServiceError(422, "System payees can't be renamed");
	}
	if (isSystemPayeeName(name)) {
		throw new ServiceError(422, `"${name}" is reserved for a system payee`);
	}
	const collision = findPayeeNameCollision(
		db,
		existing.budgetId,
		name,
		existing.id,
	);
	if (collision) {
		const details: Omit<PayeeNameCollisionBody, "error"> = {
			code: PAYEE_NAME_COLLISION,
			existingPayee: { id: collision.id, name: collision.name },
		};
		throw new ServiceError(
			409,
			`A payee named "${name}" already exists`,
			details,
		);
	}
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

	listWithReferences(budgetId: string): PayeeListItem[] {
		const rows = this.list(budgetId);
		const counts = this.referenceCounts(budgetId);
		return rows.map((row) => ({
			...row,
			isSystem: isSystemPayeeName(row.name),
			references: counts.get(row.id) ?? emptyPayeeReferenceCounts(),
		}));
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

	create(
		budgetId: string,
		draft: CreatePayeeInput,
		actorRole: BudgetRole,
	): PayeeSummary {
		requireWriteRole(actorRole);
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
			const existing = findPayeeNameCollision(tx, budgetId, input.name);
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
		actorRole: BudgetRole,
	): PayeeSummary {
		requireWriteRole(actorRole);
		const input = ledgerInput(payeeUpdateInput, draft);
		return this.db.transaction(
			(tx) => {
				const existing = tx
					.select(summary)
					.from(payee)
					.where(this.scope(budgetId, payeeId))
					.get();
				if (!existing) throw new ServiceError(404, "Payee not found");
				if (input.name !== undefined && input.name !== existing.name) {
					assertRenameAllowed(tx, existing, input.name);
				}
				requireCategories(tx, budgetId, [input.autoCategoryId ?? null]);
				// Judge the Payee as it will be, so clearing the category of an
				// Always Payee is refused as firmly as asking for Always without one.
				if (
					(input.autoCategoryMode ?? existing.autoCategoryMode) === "always" &&
					(input.autoCategoryId === undefined
						? existing.autoCategoryId
						: input.autoCategoryId) === null
				) {
					throw new ServiceError(422, "Choose a category to always use");
				}
				const row = tx
					.update(payee)
					.set({ ...input, updatedAt: new Date() })
					.where(this.scope(budgetId, payeeId))
					.returning(summary)
					.get();
				if (!row) throw new ServiceError(404, "Payee not found");
				return row;
			},
			{ behavior: "immediate" },
		);
	}

	delete(budgetId: string, payeeId: string, actorRole: BudgetRole): void {
		requireWriteRole(actorRole);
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

	/**
	 * 2-of-3 habit learning: when at least two of the Payee's three most recent
	 * countable transactions share a category, that category becomes its
	 * autoCategoryId. Runs inside the caller's transaction.
	 */
	relearnCategory(budgetId: string, payeeId: string) {
		const mode = this.db
			.select({ mode: payee.autoCategoryMode })
			.from(payee)
			.where(this.scope(budgetId, payeeId))
			.get()?.mode;
		if (mode !== "auto_learn") return;
		const recent = this.db
			.select({ categoryId: transaction.categoryId })
			.from(transaction)
			.innerJoin(payee, eq(payee.id, transaction.payeeId))
			.where(
				and(
					this.scope(budgetId, payeeId),
					isNotNull(transaction.categoryId),
					eq(transaction.reviewStatus, "reviewed"),
					eq(transaction.entryKind, "normal"),
					isNull(transaction.transferTransactionId),
					notExists(
						this.db
							.select({ id: transactionSplit.id })
							.from(transactionSplit)
							.where(eq(transactionSplit.transactionId, transaction.id)),
					),
				),
			)
			.orderBy(
				desc(transaction.date),
				desc(transaction.createdAt),
				desc(transaction.id),
			)
			.limit(3)
			.all();
		const counts = new Map<string, number>();
		for (const { categoryId } of recent) {
			if (categoryId) counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
		}
		const habit = [...counts].find(([, count]) => count >= 2)?.[0];
		if (!habit) return;
		this.db
			.update(payee)
			.set({ autoCategoryId: habit })
			.where(this.scope(budgetId, payeeId))
			.run();
	}

	private scope(budgetId: string, payeeId: string) {
		return and(eq(payee.budgetId, budgetId), eq(payee.id, payeeId));
	}
}
