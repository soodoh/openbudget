import {
	and,
	desc,
	eq,
	gt,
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
	BULK_PAYEE_ACTIONS,
	type BudgetRole,
	foldPayeeName,
	isSystemPayeeName,
	MAX_BULK_PAYEE_IDS,
	PAYEE_AUTO_CATEGORY_MODES,
} from "@/lib/contracts/common";
import {
	type BulkPayeeInput,
	type BulkPayeeResult,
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
	LedgerDb | Parameters<Parameters<LedgerDb["transaction"]>[0]>[0];

export class ServiceError extends Error {
	/**
	 * `details` are extra JSON fields for the error body, beside `error`;
	 * `headers` are extra response headers (such as `Retry-After`).
	 */
	constructor(
		readonly status:
			| 400
			| 401
			| 403
			| 404
			| 409
			| 410
			| 413
			| 415
			| 422
			| 429
			| 503,
		message: string,
		readonly details?: Record<string, unknown>,
		readonly headers?: Record<string, string>,
	) {
		super(message);
		this.name = "ServiceError";
	}
}

/** A write refused because it touches a reconciled transaction. */
export class ReconciledTransactionError extends ServiceError {
	constructor(message: string) {
		super(409, message);
		this.name = "ReconciledTransactionError";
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
		.select({
			id: budget.id,
			mode: budget.mode,
			timezone: budget.timezone,
			currency: budget.currency,
		})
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
// An action that returns a `Response` (such as a file download) is sent as is.
export async function ledgerResponse(
	action: () => unknown,
	status = 200,
): Promise<Response> {
	try {
		const result = await action();
		if (result instanceof Response) return result;
		return Response.json(result, { status });
	} catch (error) {
		if (error instanceof Response) return error;
		if (error instanceof ServiceError)
			return Response.json(
				{ ...error.details, error: error.message },
				{ status: error.status, headers: error.headers },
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
const bulkPayeeInput = z.object({
	action: z.enum(BULK_PAYEE_ACTIONS),
	payeeIds: z.array(z.string().min(1)).min(1).max(MAX_BULK_PAYEE_IDS),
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
	const collision = findPayeeNameCollision(
		db,
		existing.budgetId,
		name,
		existing.id,
	);
	// A system name is reserved until that system payee exists; after that the
	// rename collides with it like any other name, so it can be merged into.
	if (!collision && isSystemPayeeName(name)) {
		throw new ServiceError(422, `"${name}" is reserved for a system payee`);
	}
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

/** Only unused, non-system Payees can be deleted. */
function assertDeletable(
	db: DbExecutor,
	budgetId: string,
	rows: { id: string; name: string }[],
): void {
	const system = rows.find(({ name }) => isSystemPayeeName(name));
	if (system) {
		throw new ServiceError(
			422,
			`System payee "${system.name}" can't be deleted`,
		);
	}
	const counts = getPayeeReferenceCounts(
		db,
		budgetId,
		rows.map(({ id }) => id),
	);
	const used = rows.filter(({ id }) => (counts.get(id)?.total ?? 0) > 0);
	if (used.length > 0) {
		const names = used.map(({ name }) => `"${name}"`).join(", ");
		throw new ServiceError(
			409,
			`${names} ${used.length === 1 ? "is" : "are"} still used and can't be deleted`,
		);
	}
}

export class PayeeService {
	constructor(private readonly db: DbExecutor) {}

	/** With `changedAfterRevision`, only Payees changed after that Budget Revision. */
	list(
		budgetId: string,
		search?: string,
		changedAfterRevision?: number,
	): PayeeSummary[] {
		const term = search === undefined ? "" : foldPayeeName(search);
		const rows = this.db
			.select(summary)
			.from(payee)
			.where(
				and(
					eq(payee.budgetId, budgetId),
					changedAfterRevision === undefined
						? undefined
						: gt(payee.updatedRevision, changedAfterRevision),
				),
			)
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

	/** Deletes one Payee, under the same guards as a bulk Delete. */
	delete(budgetId: string, payeeId: string, actorRole: BudgetRole): void {
		this.bulkAction(
			budgetId,
			{ action: "delete", payeeIds: [payeeId] },
			actorRole,
		);
	}

	/**
	 * Bulk Hide or Delete. All-or-nothing: any Payee outside the Budget, and for
	 * Delete any system or referenced Payee, refuses the whole batch.
	 */
	bulkAction(
		budgetId: string,
		draft: BulkPayeeInput,
		actorRole: BudgetRole,
	): BulkPayeeResult {
		requireWriteRole(actorRole);
		const input = ledgerInput(bulkPayeeInput, draft);
		const payeeIds = [...new Set(input.payeeIds)];
		return this.db.transaction(
			(tx) => {
				const inBudget = and(
					eq(payee.budgetId, budgetId),
					inArray(payee.id, payeeIds),
				);
				const rows = tx
					.select({ id: payee.id, name: payee.name })
					.from(payee)
					.where(inBudget)
					.all();
				if (rows.length !== payeeIds.length) {
					throw new ServiceError(404, "Payee not found");
				}
				if (input.action === "hide") {
					tx.update(payee)
						.set({ isHidden: true, updatedAt: new Date() })
						.where(inBudget)
						.run();
					return { count: rows.length };
				}
				const byId = new Map(rows.map((row) => [row.id, row]));
				const orderedRows = payeeIds.flatMap((id) => {
					const row = byId.get(id);
					return row ? [row] : [];
				});
				// The payee FKs are ON DELETE SET NULL. Checking references inside
				// this immediate transaction keeps a delete from orphaning a row
				// added after the client made its selection.
				assertDeletable(tx, budgetId, orderedRows);
				tx.delete(payee).where(inBudget).run();
				return { count: rows.length };
			},
			{ behavior: "immediate" },
		);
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
