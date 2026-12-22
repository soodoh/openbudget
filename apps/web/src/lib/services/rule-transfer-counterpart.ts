import { and, eq, gte, isNull, lte, ne, notExists } from "drizzle-orm";
import { financialAccount, transaction, transactionSplit } from "@/db/schema";
import {
	addDays,
	dayDistance,
	type ReviewStatus,
} from "@/lib/contracts/common";
import type { TransferCounterpartPlan } from "@/lib/contracts/transaction-rules";
import { linkLegs, saveCounterpart } from "@/lib/services/paired-transfer";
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

/** Lets a retroactive apply record rows before they change, for Undo. */
export interface TransferWriteObserver {
	touch(transactionId: string): void;
	recordCreated(transactionId: string): void;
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
					addDays(source.date, -TRANSFER_COUNTERPART_WINDOW_DAYS),
				),
				lte(
					transaction.date,
					addDays(source.date, TRANSFER_COUNTERPART_WINDOW_DAYS),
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
 * counterpart, or creates one.
 */
export function linkTransferCounterpart(
	db: DbExecutor,
	source: TransferSource,
	targetAccountId: string,
	observer?: TransferWriteObserver,
): { counterpartId: string; created: boolean } {
	const found = findTransferCounterpart(db, source, targetAccountId);
	let counterpartId: string;
	if (found) {
		counterpartId = found.id;
		observer?.touch(counterpartId);
	} else {
		const target = db
			.select({ attributedUserId: financialAccount.attributedUserId })
			.from(financialAccount)
			.where(eq(financialAccount.id, targetAccountId))
			.get();
		counterpartId = saveCounterpart(db, {
			leg: source,
			counterpart: undefined,
			destination: { id: targetAccountId, ...target },
			categoryId: null,
			newLeg: {
				memo: source.memo,
				cleared: false,
				reviewStatus: source.reviewStatus,
				reviewerId: source.reviewerId,
				isHidden: source.isHidden,
			},
			allowReconciled: false,
		});
		observer?.recordCreated(counterpartId);
	}
	linkLegs(db, [source.id, counterpartId]);
	return { counterpartId, created: !found };
}
