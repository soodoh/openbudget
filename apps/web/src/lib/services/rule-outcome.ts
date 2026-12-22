/**
 * How Transaction Rules meet the ledger: what the cascade sees of a new row,
 * and how its outcome is saved. Running the cascade stays with the caller, so
 * it can preview, or decide more, between the two.
 */
import { eq } from "drizzle-orm";
import { financialAccount, payee, transactionTag } from "@/db/schema";
import type { EntryKind, ReviewStatus } from "@/lib/contracts/common";
import { type GoalLink, goalLinkOf } from "@/lib/contracts/goals";
import type * as Ledger from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { goalLinkColumns } from "./goal-links";
import { propagateAttributionToInheritedSplits } from "./member-attribution";
import type { DbExecutor } from "./payee-service";
import {
	addCatalogPayee,
	type RuleEngineCatalog,
	type RuleEvaluation,
	type RuleSplitLine,
	type RuleSubject,
	resolveRulePayeeName,
} from "./rule-engine-service";
import {
	linkTransferCounterpart,
	type TransferWriteObserver,
} from "./rule-transfer-counterpart";
import { replaceSplitLines, type SplitLine } from "./split-lines";
import { createTransactionEntry } from "./transaction-service";

/** What a caller knows about a row not in the ledger yet. Omitted fields get a new row's defaults. */
export type NewRuleRow = Pick<
	Ledger.CreateTransactionInput,
	| "accountId"
	| "amount"
	| "originalStatement"
	| "payeeId"
	| "categoryId"
	| "transferAccountId"
	| "memo"
	| "tagIds"
	| "isHidden"
	| "reviewStatus"
	| "reviewerId"
	| "attributedUserId"
	| "goalId"
	| "goalLinkKind"
> & { payeeName?: string | null; isSplit?: boolean; entryKind?: EntryKind };

/**
 * A new row as the cascade sees it. Without its own Member Attribution it
 * inherits its account's, as it will on save; an explicit null stays Shared.
 */
export function newRowRuleSubject(
	db: DbExecutor,
	catalog: RuleEngineCatalog,
	row: NewRuleRow,
): RuleSubject {
	return {
		accountId: row.accountId,
		amount: row.amount,
		originalStatement: row.originalStatement ?? null,
		payee: newRowPayee(catalog, row),
		categoryId: row.categoryId ?? null,
		isSplit: row.isSplit ?? false,
		transferAccountId: row.transferAccountId ?? null,
		memo: row.memo ?? null,
		tagIds: [...new Set(row.tagIds ?? [])],
		isHidden: row.isHidden ?? false,
		reviewStatus: row.reviewStatus ?? "needs_review",
		reviewerId: row.reviewerId ?? null,
		attributedUserId:
			row.attributedUserId === undefined
				? accountAttribution(db, row.accountId)
				: row.attributedUserId,
		goalId: row.goalId ?? null,
		goalLinkKind: row.goalLinkKind ?? null,
		entryKind: row.entryKind ?? "normal",
	};
}

/** `payeeId` wins over `payeeName`; an unknown id or a blank name is no Payee. */
function newRowPayee(
	catalog: RuleEngineCatalog,
	{ payeeId, payeeName }: Pick<NewRuleRow, "payeeId" | "payeeName">,
): RuleSubject["payee"] {
	if (payeeId) {
		const known = catalog.payeesById.get(payeeId);
		return known ? { id: known.id, name: known.name } : null;
	}
	return payeeName?.trim() ? resolveRulePayeeName(catalog, payeeName) : null;
}

/** Null for a missing account too, so the save answers with its own 404. */
function accountAttribution(db: DbExecutor, accountId: string): string | null {
	return (
		db
			.select({ attributedUserId: financialAccount.attributedUserId })
			.from(financialAccount)
			.where(eq(financialAccount.id, accountId))
			.get()?.attributedUserId ?? null
	);
}

export type RuleOutcome = Pick<RuleEvaluation, "before" | "after">;

export interface RuleOutcomeContext {
	budgetId: string;
	/** Payees created here are added, so later rows in the run reuse them. */
	catalog: RuleEngineCatalog;
	/** Retroactive apply's Undo recorder. */
	observer?: TransferWriteObserver;
}

/** The row's own columns. Every field is required. */
export interface RuleOutcomeColumns {
	payeeId: string | null;
	categoryId: string | null;
	memo: string | null;
	isHidden: boolean;
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
	attributedUserId: string | null;
	goalId: string | null;
	goalLinkKind: GoalLink["goalLinkKind"] | null;
}

/**
 * Writes an outcome straight to the ledger, inside the caller's write
 * transaction. `saveRow` inserts or updates the row and returns its id. A
 * Payee a rule named is created only here, once the cascade has settled, so a
 * raw statement a rule renamed never becomes a Payee.
 */
export function writeRuleOutcome(
	db: DbExecutor,
	{ budgetId, catalog, observer }: RuleOutcomeContext,
	{ before, after, date }: RuleOutcome & { date: string },
	saveRow: (columns: RuleOutcomeColumns) => string,
): string {
	const transactionId = saveRow({
		payeeId: savedPayeeId(db, budgetId, catalog, after.payee),
		categoryId: after.categoryId,
		memo: after.memo,
		isHidden: after.isHidden,
		reviewStatus: after.reviewStatus,
		reviewerId: after.reviewerId,
		attributedUserId: after.attributedUserId,
		...goalLinkColumns(goalLinkOf(after)),
	});
	db.delete(transactionTag)
		.where(eq(transactionTag.transactionId, transactionId))
		.run();
	if (after.tagIds.length > 0) {
		db.insert(transactionTag)
			.values(after.tagIds.map((tagId) => ({ transactionId, tagId })))
			.run();
	}
	// Set only on rows the rules split; already-split rows keep their lines,
	// with inherited split lines following any parent attribution change.
	if (after.splitLines) {
		replaceSplitLines(
			db,
			transactionId,
			after.splitLines.map(ruleSplitLineToWrite),
		);
	} else if (before.isSplit) {
		propagateAttributionToInheritedSplits(
			db,
			transactionId,
			before.attributedUserId,
			after.attributedUserId,
		);
	}
	const convertedTo = convertedTransferAccountId({ before, after });
	if (convertedTo !== null) {
		linkTransferCounterpart(
			db,
			{
				id: transactionId,
				accountId: after.accountId,
				date,
				amount: after.amount,
				memo: after.memo,
				reviewStatus: after.reviewStatus,
				reviewerId: after.reviewerId,
				isHidden: after.isHidden,
			},
			convertedTo,
			observer,
		);
	}
	return transactionId;
}

/** The outcome's Payee, created unless an earlier row in the run already did. */
function savedPayeeId(
	db: DbExecutor,
	budgetId: string,
	catalog: RuleEngineCatalog,
	outcome: RuleSubject["payee"],
): string | null {
	if (!outcome || outcome.id !== null) return outcome?.id ?? null;
	const { id: existing, name } = resolveRulePayeeName(catalog, outcome.name);
	if (existing !== null) return existing;
	const id = generateId();
	db.insert(payee).values({ id, budgetId, name }).run();
	addCatalogPayee(catalog, { id, name, autoCategoryId: null });
	return id;
}

/** The split line that writing `line` leaves on the row. */
function ruleSplitLineToWrite(line: RuleSplitLine): SplitLine {
	return {
		categoryId: line.categoryId,
		payeeId: line.payee?.id ?? null,
		amount: line.amount,
		memo: line.memo,
		attributedUserId: line.attributedUserId,
		goalLink: goalLinkOf(line),
		tagIds: line.tagIds,
	};
}

/** The account a Convert to Transfer made the row a transfer with, or null. */
function convertedTransferAccountId({
	before,
	after,
}: RuleOutcome): string | null {
	return before.transferAccountId === null ? after.transferAccountId : null;
}

/**
 * Saves a draft with its outcome through the register's save checks and Payee
 * learning, inside the caller's write transaction. Payee, Goal link and Member
 * Attribution fields the rules left alone keep the draft's own values, so an
 * invalid one is still rejected. Explicit split lines are kept. The returned
 * entry predates the link of a converted transfer; read it again to see that.
 */
export function createRuleOutcomeEntry(
	db: DbExecutor,
	budgetId: string,
	draft: Ledger.CreateTransactionInput,
	outcome: RuleOutcome,
): Ledger.TransactionDto {
	const { before, after } = outcome;
	const created = createTransactionEntry(db, budgetId, {
		...draft,
		...changedPayeeFields(outcome),
		...(before.goalId !== after.goalId ||
		before.goalLinkKind !== after.goalLinkKind
			? goalLinkColumns(goalLinkOf(after))
			: {}),
		...(before.attributedUserId !== after.attributedUserId
			? { attributedUserId: after.attributedUserId }
			: {}),
		categoryId: after.categoryId,
		memo: after.memo,
		tagIds: after.tagIds,
		isHidden: after.isHidden,
		reviewStatus: after.reviewStatus,
		reviewerId: after.reviewerId,
		splits: after.splitLines
			? after.splitLines.map((line) => {
					const { goalLink, tagIds, ...fields } = ruleSplitLineToWrite(line);
					return {
						...fields,
						tagIds: [...tagIds],
						...goalLinkColumns(goalLink),
					};
				})
			: draft.splits,
	});
	const convertedTo = convertedTransferAccountId(outcome);
	if (convertedTo !== null) linkTransferCounterpart(db, created, convertedTo);
	return created;
}

/** The draft's Payee fields to replace, or none while the rules left it alone. */
function changedPayeeFields({
	before: { payee: before },
	after: { payee: after },
}: RuleOutcome): Pick<Ledger.CreateTransactionInput, "payeeId" | "payeeName"> {
	if (before?.id === after?.id && before?.name === after?.name) return {};
	if (!after) return { payeeId: null, payeeName: undefined };
	return after.id
		? { payeeId: after.id, payeeName: undefined }
		: { payeeId: undefined, payeeName: after.name };
}
