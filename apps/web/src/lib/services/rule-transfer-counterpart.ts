import { and, eq, gte, inArray, isNull, lte, ne, notExists } from "drizzle-orm";
import { financialAccount, transaction, transactionSplit } from "@/db/schema";
import type { ReviewStatus } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import type { DbExecutor } from "@/lib/services/payee-service";

/** How far apart, in days, a counterpart's date may be from the row's. */
export const TRANSFER_COUNTERPART_WINDOW_DAYS = 3;

/** The row a Convert to Transfer rule turned into one side of a transfer. */
export interface TransferSource {
	id: string;
	accountId: string;
	date: string;
	amount: number;
	memo: string | null;
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
	isHidden: boolean;
}

/** Whether the other side will link an existing row or be created. */
export type TransferCounterpartPlan =
	| { action: "link"; transactionId: string; date: string }
	| { action: "create" };

/** Lets a retroactive apply record rows before they change, for Undo. */
export interface TransferWriteObserver {
	touch(transactionId: string): void;
	recordCreated(transactionId: string): void;
}

function shiftDate(date: string, days: number): string {
	const at = new Date(`${date}T00:00:00Z`);
	at.setUTCDate(at.getUTCDate() + days);
	return at.toISOString().slice(0, 10);
}

function dayDistance(a: string, b: string): number {
	return Math.abs(
		(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000,
	);
}

/**
 * An existing row in `targetAccountId` that can be the other side: not a
 * transfer or split already, the opposite-signed amount of the same size,
 * dated within ±3 days. The closest date wins, then the lowest id.
 */
export function findTransferCounterpart(
	db: DbExecutor,
	source: Pick<TransferSource, "id" | "date" | "amount">,
	targetAccountId: string,
): { id: string; date: string } | null {
	const candidates = db
		.select({ id: transaction.id, date: transaction.date })
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, targetAccountId),
				ne(transaction.id, source.id),
				eq(transaction.amount, -source.amount),
				eq(transaction.entryKind, "normal"),
				isNull(transaction.transferTransactionId),
				gte(
					transaction.date,
					shiftDate(source.date, -TRANSFER_COUNTERPART_WINDOW_DAYS),
				),
				lte(
					transaction.date,
					shiftDate(source.date, TRANSFER_COUNTERPART_WINDOW_DAYS),
				),
				notExists(
					db
						.select({ id: transactionSplit.id })
						.from(transactionSplit)
						.where(eq(transactionSplit.transactionId, transaction.id)),
				),
			),
		)
		.all();
	candidates.sort(
		(a, b) =>
			dayDistance(a.date, source.date) - dayDistance(b.date, source.date) ||
			a.id.localeCompare(b.id),
	);
	return candidates[0] ?? null;
}

/** What Convert to Transfer would do for the row, without writing anything. */
export function planTransferCounterpart(
	db: DbExecutor,
	source: Pick<TransferSource, "id" | "date" | "amount">,
	targetAccountId: string,
): TransferCounterpartPlan {
	const found = findTransferCounterpart(db, source, targetAccountId);
	return found
		? { action: "link", transactionId: found.id, date: found.date }
		: { action: "create" };
}

/**
 * Pairs `source` with the other side in `targetAccountId`: links an existing
 * counterpart, or creates one. The counterpart keeps a Category only when it
 * is the Budget Account side of a transfer with a Tracking Account.
 */
export function linkTransferCounterpart(
	db: DbExecutor,
	source: TransferSource,
	targetAccountId: string,
	observer?: TransferWriteObserver,
): { counterpartId: string; created: boolean } {
	const accounts = new Map(
		db
			.select({ id: financialAccount.id, onBudget: financialAccount.onBudget })
			.from(financialAccount)
			.where(inArray(financialAccount.id, [source.accountId, targetAccountId]))
			.all()
			.map((account) => [account.id, account.onBudget]),
	);
	const counterpartCarriesCategory =
		accounts.get(targetAccountId) === true &&
		accounts.get(source.accountId) === false;
	const now = new Date();
	const found = findTransferCounterpart(db, source, targetAccountId);
	let counterpartId: string;
	if (found) {
		counterpartId = found.id;
		observer?.touch(counterpartId);
		db.update(transaction)
			.set({
				transferTransactionId: source.id,
				...(counterpartCarriesCategory ? {} : { categoryId: null }),
				updatedAt: now,
			})
			.where(eq(transaction.id, counterpartId))
			.run();
	} else {
		counterpartId = generateId();
		db.insert(transaction)
			.values({
				id: counterpartId,
				accountId: targetAccountId,
				date: source.date,
				amount: -source.amount,
				payeeId: null,
				categoryId: null,
				memo: source.memo,
				cleared: false,
				reconciled: false,
				transferTransactionId: source.id,
				reviewStatus: source.reviewStatus,
				reviewerId: source.reviewerId,
				isHidden: source.isHidden,
				entryKind: "normal",
				createdAt: now,
				updatedAt: now,
			})
			.run();
		observer?.recordCreated(counterpartId);
	}
	db.update(transaction)
		.set({ transferTransactionId: counterpartId, updatedAt: now })
		.where(eq(transaction.id, source.id))
		.run();
	return { counterpartId, created: !found };
}
