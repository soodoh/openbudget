import type { BudgetRole } from "@/lib/contracts/common";
import type * as Ledger from "@/lib/contracts/ledger";
import {
	type DbExecutor,
	type LedgerDb,
	requireWriteRole,
} from "@/lib/services/payee-service";
import {
	addCatalogPayee,
	type BudgetRuleSet,
	loadBudgetRuleSet,
	type RuleEngineCatalog,
	type RuleSubject,
	resolveRulePayeeName,
} from "@/lib/services/rule-engine-service";
import { linkTransferCounterpart } from "@/lib/services/rule-transfer-counterpart";
import {
	createTransactionEntry,
	TransactionService,
} from "@/lib/services/transaction-service";

function draftSubject(
	catalog: RuleEngineCatalog,
	draft: Ledger.CreateTransactionInput,
): RuleSubject {
	let payee: RuleSubject["payee"] = null;
	if (draft.payeeId) {
		const known = catalog.payeesById.get(draft.payeeId);
		payee = known ? { id: known.id, name: known.name } : null;
	} else if (draft.payeeName?.trim()) {
		payee = resolveRulePayeeName(catalog, draft.payeeName);
	}
	return {
		accountId: draft.accountId,
		amount: draft.amount,
		originalStatement: draft.originalStatement ?? null,
		payee,
		categoryId: draft.categoryId ?? null,
		isSplit: (draft.splits?.length ?? 0) > 0,
		transferAccountId: draft.transferAccountId ?? null,
		memo: draft.memo ?? null,
		tagIds: [...new Set(draft.tagIds ?? [])],
		isHidden: draft.isHidden ?? false,
		reviewStatus: draft.reviewStatus ?? "needs_review",
		reviewerId: draft.reviewerId ?? null,
		entryKind: "normal",
	};
}

/** The draft's own Payee fields while the rules left the Payee alone. */
function payeeFields(
	draft: Ledger.CreateTransactionInput,
	before: RuleSubject["payee"],
	after: RuleSubject["payee"],
): Pick<Ledger.CreateTransactionInput, "payeeId" | "payeeName"> {
	if (before?.id === after?.id && before?.name === after?.name) {
		return { payeeId: draft.payeeId, payeeName: draft.payeeName };
	}
	if (!after) return { payeeId: null, payeeName: undefined };
	return after.id
		? { payeeId: after.id, payeeName: undefined }
		: { payeeId: undefined, payeeName: after.name };
}

/**
 * Creates one transaction inside the caller's write transaction after running
 * an already loaded rule set's Transaction Rules cascade (and Payee fallback)
 * on the draft, as ingestion does. Explicit split lines are kept: an already
 * split draft is never Auto-Split. A Convert to Transfer links an existing
 * counterpart or creates one, as on import. A Payee the save creates is added
 * to `ruleSet.catalog`, so later drafts in the same run reuse it. The caller
 * checks the actor's role.
 */
export function createEntryApplyingRules(
	tx: DbExecutor,
	budgetId: string,
	ruleSet: BudgetRuleSet,
	draft: Ledger.CreateTransactionInput,
): Ledger.TransactionDto {
	const before = draftSubject(ruleSet.catalog, draft);
	const { after } = ruleSet.evaluate(before);
	const convertTo =
		before.transferAccountId === null ? after.transferAccountId : null;
	const created = createTransactionEntry(tx, budgetId, {
		...draft,
		...payeeFields(draft, before.payee, after.payee),
		categoryId: after.splitLines ? null : after.categoryId,
		memo: after.memo,
		tagIds: after.tagIds,
		isHidden: after.isHidden,
		reviewStatus: after.reviewStatus,
		reviewerId: after.reviewerId,
		splits: after.splitLines
			? after.splitLines.map((line) => ({
					categoryId: line.categoryId,
					payeeId: line.payee?.id ?? null,
					memo: line.memo,
					tagIds: line.tagIds,
					amount: line.amount,
				}))
			: draft.splits,
	});
	if (
		created.payeeId !== null &&
		created.payeeName !== null &&
		!ruleSet.catalog.payeesById.has(created.payeeId)
	) {
		addCatalogPayee(ruleSet.catalog, {
			id: created.payeeId,
			name: created.payeeName,
			autoCategoryId: null,
		});
	}
	if (convertTo !== null) {
		linkTransferCounterpart(
			tx,
			{
				id: created.id,
				accountId: created.accountId,
				date: created.date,
				amount: created.amount,
				memo: created.memo,
				reviewStatus: created.reviewStatus,
				reviewerId: created.reviewerId,
				isHidden: created.isHidden,
			},
			convertTo,
		);
	}
	return created;
}

/**
 * Creates one transaction after running the Budget's Transaction Rules on the
 * draft; see `createEntryApplyingRules`.
 */
export function createTransactionApplyingRules(
	db: LedgerDb,
	budgetId: string,
	draft: Ledger.CreateTransactionInput,
	actorRole: BudgetRole,
): Ledger.TransactionDto {
	requireWriteRole(actorRole);
	const id = db.transaction(
		(tx) =>
			createEntryApplyingRules(
				tx,
				budgetId,
				loadBudgetRuleSet(tx, budgetId),
				draft,
			).id,
		{ behavior: "immediate" },
	);
	return new TransactionService(db).getById(budgetId, id);
}
