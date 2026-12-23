/**
 * What must hold between the two legs of a transfer, for every writer that
 * links, edits, removes or unlinks one. Amounts are opposite; dates may
 * differ, because each is a fact of its own account.
 *
 * A counterpart is the leg the caller is not saving: the other side of a
 * whole transfer, or the leg behind a split transfer line, which points at
 * the parent transaction. Every function runs inside the caller's write
 * transaction.
 */
import { and, eq, inArray } from "drizzle-orm";
import { category, financialAccount, transaction } from "@/db/schema";
import { writeSyncTombstones } from "@/lib/bank-sync/tombstones";
import type { TransferPairSnapshot } from "@/lib/contracts/bank-sync";
import { goalLinkAmountRefusal, goalLinkOf } from "@/lib/contracts/goals";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	ReconciledTransactionError,
	ServiceError,
} from "./payee-service";
import { transferCategoryAccountId } from "./transfer-validation";

/**
 * The leg the caller is saving, as it will be after the save. For a split
 * line: the parent's id, account and date, with the line's amount.
 */
export interface SavedLeg {
	id: string;
	accountId: string;
	date: string;
	amount: number;
	/** Before the save; absent for a new row. */
	previous?: { accountId: string; date: string };
}

export type CounterpartRow = Pick<
	typeof transaction.$inferSelect,
	| "id"
	| "accountId"
	| "date"
	| "amount"
	| "categoryId"
	| "reconciled"
	| "goalId"
	| "goalLinkKind"
>;

/**
 * What only a newly created counterpart takes from its caller. Never
 * `scheduledTransactionId`: only a posting's primary row carries it.
 */
export type NewLegFields = Pick<
	typeof transaction.$inferInsert,
	"memo" | "cleared" | "reviewStatus" | "reviewerId" | "reviewNote" | "isHidden"
>;

interface ReconciledOverride {
	/** Skips the reconciled guard. */
	allowReconciled: boolean;
}

/** Ends auto-pairing for good: Bank Sync never pairs the row again. */
const UNPAIRED = {
	transferTransactionId: null,
	matchState: "none",
	transferPairSnapshot: null,
	transferPairUnlinked: true,
} as const;

/**
 * Links two existing rows as one transfer, never changing a date or amount.
 * Only the Budget Account side of a transfer with a Tracking Account keeps
 * its Category. `autoPaired` also records what `unlinkLegs` restores.
 */
export function linkLegs(
	db: DbExecutor,
	legIds: readonly [string, string],
	{ autoPaired = false }: { autoPaired?: boolean } = {},
): void {
	const [a, b] = legIds.map((id) => {
		const leg = db
			.select({
				id: transaction.id,
				categoryId: transaction.categoryId,
				account: {
					id: financialAccount.id,
					onBudget: financialAccount.onBudget,
				},
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, transaction.accountId),
			)
			.where(eq(transaction.id, id))
			.get();
		if (!leg) throw new ServiceError(404, "Transaction not found");
		return leg;
	});
	const categoryAccountId = transferCategoryAccountId(a.account, b.account);
	for (const [leg, other] of [
		[a, b],
		[b, a],
	]) {
		const snapshot: TransferPairSnapshot = { categoryId: leg.categoryId };
		db.update(transaction)
			.set({
				transferTransactionId: other.id,
				categoryId:
					categoryAccountId === leg.account.id ? leg.categoryId : null,
				...(autoPaired
					? {
							matchState: "transfer_auto_paired" as const,
							transferPairSnapshot: snapshot,
						}
					: {}),
			})
			.where(eq(transaction.id, leg.id))
			.run();
	}
}

/**
 * The counterpart's date after the save. Legs that shared a date move
 * together; dates that already differ are separate facts and stay apart.
 */
function counterpartDate(counterpart: CounterpartRow, leg: SavedLeg): string {
	return counterpart.date === leg.previous?.date ? leg.date : counterpart.date;
}

/**
 * Refuses a save that would change a reconciled counterpart's account, amount
 * or date, move the saved leg to another account, or remove the counterpart
 * (`destinationId` null). `saveCounterpart` checks this itself; call it alone
 * to refuse before other validation.
 */
export function requireCounterpartUnlocked(
	counterpart: CounterpartRow | undefined,
	leg: SavedLeg,
	destinationId: string | null,
	allowReconciled: boolean,
): void {
	if (allowReconciled || !counterpart?.reconciled) return;
	if (
		counterpart.accountId !== destinationId ||
		counterpart.amount !== -leg.amount ||
		counterpart.date !== counterpartDate(counterpart, leg) ||
		(leg.previous && leg.previous.accountId !== leg.accountId)
	) {
		throw new ReconciledTransactionError(
			"Cannot change reconciled transaction facts",
		);
	}
}

/**
 * Creates the missing counterpart, or makes the existing one follow the saved
 * leg, writing it only when its account, amount, date or Category changes.
 * The caller links its own side. Returns the counterpart's id.
 */
export function saveCounterpart(
	db: DbExecutor,
	{
		leg,
		counterpart,
		destination,
		categoryId,
		newLeg,
		allowReconciled,
	}: {
		leg: SavedLeg;
		counterpart: CounterpartRow | undefined;
		destination: { id: string; attributedUserId?: string | null };
		/** What the counterpart holds, already placed on the right side. */
		categoryId: string | null;
		newLeg: NewLegFields;
	} & ReconciledOverride,
): string {
	if (!counterpart) {
		const id = generateId();
		db.insert(transaction)
			.values({
				...newLeg,
				id,
				accountId: destination.id,
				date: leg.date,
				amount: -leg.amount,
				categoryId,
				transferTransactionId: leg.id,
				attributedUserId: destination.attributedUserId ?? null,
			})
			.run();
		return id;
	}
	requireCounterpartUnlocked(counterpart, leg, destination.id, allowReconciled);
	const next = {
		accountId: destination.id,
		amount: -leg.amount,
		date: counterpartDate(counterpart, leg),
		categoryId,
	};
	const link = goalLinkOf(counterpart);
	const linkRefusal =
		link && goalLinkAmountRefusal(link.goalLinkKind, next.amount);
	if (linkRefusal) {
		throw new ServiceError(
			422,
			`${linkRefusal}; unlink the transfer's other side first`,
		);
	}
	const moves = counterpart.accountId !== next.accountId;
	if (
		moves ||
		counterpart.amount !== next.amount ||
		counterpart.date !== next.date ||
		counterpart.categoryId !== next.categoryId
	) {
		db.update(transaction)
			// Reconciliation belongs to the old account's statement.
			.set({ ...next, ...(moves ? { reconciled: false } : {}) })
			.where(eq(transaction.id, counterpart.id))
			.run();
	}
	return counterpart.id;
}

/**
 * Deletes counterparts whose other side, `survivorId`, stays. Bank Sync
 * neither imports them again nor pairs an auto-paired survivor again. The
 * caller drops its own link to them, and split lines that point at them,
 * first.
 */
export function removeCounterparts(
	db: DbExecutor,
	survivorId: string,
	counterparts: readonly Pick<CounterpartRow, "id" | "reconciled">[],
	{ allowReconciled }: ReconciledOverride,
): void {
	if (counterparts.length === 0) return;
	if (!allowReconciled && counterparts.some((leg) => leg.reconciled)) {
		throw new ReconciledTransactionError(
			"Cannot remove a reconciled transfer counterpart",
		);
	}
	const ids = counterparts.map((leg) => leg.id);
	writeSyncTombstones(db, ids);
	db.delete(transaction).where(inArray(transaction.id, ids)).run();
	db.update(transaction)
		.set(UNPAIRED)
		.where(
			and(
				eq(transaction.id, survivorId),
				eq(transaction.matchState, "transfer_auto_paired"),
			),
		)
		.run();
}

/**
 * Splits an auto-paired transfer into two independent rows, each with the
 * Category it had before pairing unless that was deleted since.
 */
export function unlinkLegs(
	db: DbExecutor,
	legs: readonly {
		id: string;
		reconciled: boolean;
		snapshot: TransferPairSnapshot | null;
	}[],
): void {
	if (legs.some((leg) => leg.reconciled)) {
		throw new ReconciledTransactionError(
			"Reconciled transfers cannot be unlinked",
		);
	}
	for (const { id, snapshot } of legs) {
		const restored = snapshot?.categoryId
			? db
					.select({ id: category.id })
					.from(category)
					.where(eq(category.id, snapshot.categoryId))
					.get()
			: undefined;
		db.update(transaction)
			.set({ ...UNPAIRED, categoryId: restored?.id ?? null })
			.where(eq(transaction.id, id))
			.run();
	}
}
