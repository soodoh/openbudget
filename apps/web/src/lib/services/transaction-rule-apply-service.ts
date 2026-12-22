import { and, eq } from "drizzle-orm";
import {
	payee,
	transaction,
	transactionRule,
	transactionRuleApplyBatch,
	transactionTag,
} from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { goalLinkOf } from "@/lib/contracts/goals";
import {
	type ApplyTransactionRulesInput,
	applyTransactionRulesInput,
	type PreviewTransactionRuleApplyInput,
	previewTransactionRuleApplyInput,
	ruleRequiresRepair,
	type TransactionRuleApplyPreview,
	type TransactionRuleApplyResult,
	type TransactionRuleDefinition,
	type TransactionRuleUndoResult,
	type UndoTransactionRuleApplyInput,
	undoTransactionRuleApplyInput,
} from "@/lib/contracts/transaction-rules";
import { generateId } from "@/lib/id";
import { goalLinkColumns } from "@/lib/services/goal-links";
import { propagateAttributionToInheritedSplits } from "@/lib/services/member-attribution";
import {
	type DbExecutor,
	ledgerInput,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import {
	captureRuleApplyRows,
	changedSinceApply,
	fingerprint,
	RuleApplyRecorder,
	restoreRuleApplyBatch,
} from "@/lib/services/rule-apply-snapshot";
import {
	dryRunTransactionRules,
	type RuleDryRunRow,
} from "@/lib/services/rule-dry-run";
import {
	addCatalogPayee,
	loadBudgetRuleSet,
	type RuleEngineCatalog,
	type RuleSubject,
	resolveRulePayeeName,
	ruleSplitLineToWrite,
} from "@/lib/services/rule-engine-service";
import {
	findTransferCounterpart,
	linkTransferCounterpart,
} from "@/lib/services/rule-transfer-counterpart";
import { replaceSplitLines } from "@/lib/services/split-lines";

/** How long Undo stays available after an apply. */
export const RULE_APPLY_UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;

/** A row a retroactive apply changes, with the rules' outcome. */
interface PlannedRow {
	transactionId: string;
	date: string;
	reconciled: boolean;
	before: RuleSubject;
	/** The cascade's result; with the Payee fallback only for Run All. */
	after: RuleSubject;
}

interface ApplyPlan {
	rows: PlannedRow[];
	alreadySplitGuarded: number;
	previewVersion: string;
}

/**
 * What applying changes on the row, or null when nothing does. Run All ends
 * with the Payee fallback, as an import does; applying one rule runs only
 * that rule, so the fallback is left out and the row changes only when the
 * rule changed it.
 */
function ruleOutcome(
	row: RuleDryRunRow,
	withFallback: boolean,
): RuleSubject | null {
	const { before, after, steps, fallback, changed } = row.evaluation;
	if (withFallback) return changed ? after : null;
	if (!steps.some((step) => step.changes.length > 0)) return null;
	return fallback.status === "applied"
		? { ...after, categoryId: before.categoryId }
		: after;
}

/**
 * Applies saved Transaction Rules to existing rows, and undoes the Budget's
 * latest apply. Owners and Editors only.
 */
export class TransactionRuleApplyService {
	constructor(private readonly db: DbExecutor) {}

	/** One saved rule on its own, or every saved rule in cascade order. */
	private scopeRules(
		db: DbExecutor,
		budgetId: string,
		ruleId: string | null,
	): TransactionRuleDefinition[] | undefined {
		if (ruleId === null) return undefined;
		const rule = db
			.select()
			.from(transactionRule)
			.where(
				and(
					eq(transactionRule.budgetId, budgetId),
					eq(transactionRule.id, ruleId),
				),
			)
			.get();
		if (!rule) throw new ServiceError(404, "Transaction Rule not found");
		if (ruleRequiresRepair(rule)) {
			throw new ServiceError(
				422,
				`Fix and save this rule before applying it. ${rule.warningMessage ?? ""}`.trim(),
			);
		}
		// Applying one rule runs it even while it is switched off for imports.
		return [{ ...rule, enabled: true, stopProcessing: false, priority: 0 }];
	}

	private plan(
		db: DbExecutor,
		budgetId: string,
		ruleId: string | null,
	): ApplyPlan {
		requireBudget(db, budgetId);
		const dryRun = dryRunTransactionRules(db, budgetId, {
			rules: this.scopeRules(db, budgetId, ruleId),
		});
		const rows = dryRun.flatMap((row): PlannedRow[] => {
			const after = ruleOutcome(row, ruleId === null);
			return after
				? [
						{
							transactionId: row.transactionId,
							date: row.date,
							reconciled: row.reconciled,
							before: row.evaluation.before,
							after,
						},
					]
				: [];
		});
		rows.sort((a, b) => a.transactionId.localeCompare(b.transactionId));
		// The other side a conversion would link is part of what was previewed,
		// so a change to it must invalidate the preview too.
		const counterparts = new Map(
			rows.flatMap((row) => {
				const target = row.after.transferAccountId;
				if (row.before.transferAccountId !== null || target === null) return [];
				const found = findTransferCounterpart(
					db,
					{ id: row.transactionId, date: row.date, amount: row.before.amount },
					target,
				);
				return [[row.transactionId, found?.id ?? null] as const];
			}),
		);
		const states = captureRuleApplyRows(db, [
			...rows.map((row) => row.transactionId),
			...[...counterparts.values()].filter((id) => id !== null),
		]);
		return {
			rows,
			alreadySplitGuarded: dryRun.filter((row) =>
				row.evaluation.steps.some((step) =>
					step.guards.includes("already_split"),
				),
			).length,
			previewVersion: fingerprint({
				ruleId,
				rows: rows.map((row) => {
					const counterpartId = counterparts.get(row.transactionId) ?? null;
					return [
						states.get(row.transactionId) ?? null,
						row.after,
						counterpartId && (states.get(counterpartId) ?? null),
					];
				}),
			}),
		};
	}

	/** Counts for the confirmation dialog; nothing is saved. */
	preview(
		budgetId: string,
		draft: PreviewTransactionRuleApplyInput,
		actorRole: BudgetRole,
	): TransactionRuleApplyPreview {
		requireWriteRole(actorRole);
		const { ruleId } = ledgerInput(previewTransactionRuleApplyInput, draft);
		const plan = this.plan(this.db, budgetId, ruleId);
		const reconciledMatched = plan.rows.filter((row) => row.reconciled).length;
		return {
			ruleId,
			willUpdate: plan.rows.length - reconciledMatched,
			reconciledMatched,
			alreadySplitGuarded: plan.alreadySplitGuarded,
			previewVersion: plan.previewVersion,
		};
	}

	/**
	 * Writes the rules' changes to every previewed row, skipping reconciled rows
	 * unless opted in. If any previewed row changed since the preview, nothing
	 * is written. The batch replaces the Budget's previous Undo snapshot.
	 */
	apply(
		budgetId: string,
		draft: ApplyTransactionRulesInput,
		actorRole: BudgetRole,
	): TransactionRuleApplyResult {
		requireWriteRole(actorRole);
		const input = ledgerInput(applyTransactionRulesInput, draft);
		return this.db.transaction(
			(tx) => {
				const plan = this.plan(tx, budgetId, input.ruleId);
				if (plan.previewVersion !== input.previewVersion) {
					throw new ServiceError(
						409,
						"Transactions changed since the preview. Review the new counts and apply again.",
					);
				}
				const targets = plan.rows.filter(
					(row) => input.includeReconciled || !row.reconciled,
				);
				if (targets.length === 0) {
					return { batchId: null, updatedCount: 0, expiresAt: null };
				}
				const { catalog } = loadBudgetRuleSet(tx, budgetId);
				const recorder = new RuleApplyRecorder(tx);
				for (const row of targets) {
					writeRuleOutcome(tx, { budgetId, catalog, recorder }, row);
				}
				const snapshot = recorder.finish();
				const batchId = generateId();
				const expiresAt = new Date(Date.now() + RULE_APPLY_UNDO_WINDOW_MS);
				tx.delete(transactionRuleApplyBatch)
					.where(eq(transactionRuleApplyBatch.budgetId, budgetId))
					.run();
				tx.insert(transactionRuleApplyBatch)
					.values({ budgetId, id: batchId, snapshot, expiresAt })
					.run();
				return {
					batchId,
					updatedCount: targets.length,
					expiresAt: expiresAt.toISOString(),
				};
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Restores every row of the Budget's latest batch, or refuses as a whole if
	 * any of them changed since the apply.
	 */
	undo(
		budgetId: string,
		draft: UndoTransactionRuleApplyInput,
		actorRole: BudgetRole,
	): TransactionRuleUndoResult {
		requireWriteRole(actorRole);
		const { batchId } = ledgerInput(undoTransactionRuleApplyInput, draft);
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				const batch = tx
					.select()
					.from(transactionRuleApplyBatch)
					.where(eq(transactionRuleApplyBatch.budgetId, budgetId))
					.get();
				if (
					!batch ||
					batch.id !== batchId ||
					batch.expiresAt.getTime() <= Date.now()
				) {
					throw new ServiceError(
						409,
						"This apply can no longer be undone. Undo lasts 24 hours and only for the latest apply.",
					);
				}
				if (changedSinceApply(tx, batch.snapshot).length > 0) {
					throw new ServiceError(
						409,
						"Some transactions changed after the apply, so Undo changed nothing.",
					);
				}
				restoreRuleApplyBatch(tx, budgetId, batch.snapshot);
				tx.delete(transactionRuleApplyBatch)
					.where(eq(transactionRuleApplyBatch.budgetId, budgetId))
					.run();
				return { restoredCount: batch.snapshot.rows.length };
			},
			{ behavior: "immediate" },
		);
	}
}

/** What writing one row's outcome needs from its batch. */
export interface RuleApplyWriteContext {
	budgetId: string;
	/** Payees created mid-batch are added so later rows reuse them. */
	catalog: RuleEngineCatalog;
	recorder: RuleApplyRecorder;
}

/**
 * Writes one row's rule outcome. Auto-Split (#131) and Convert to Transfer
 * (#132) extend this; they `touch` any counterpart before changing it and
 * `recordCreated` any row they insert, so Undo can restore the batch.
 * Convert to Transfer links or creates the other side after the row's own
 * fields are written.
 */
function writeRuleOutcome(
	db: DbExecutor,
	{ budgetId, catalog, recorder }: RuleApplyWriteContext,
	{ transactionId, date, before, after }: PlannedRow,
): void {
	recorder.touch(transactionId);
	// An earlier row in this batch may have linked this one as its transfer
	// counterpart; its plan predates that, so it must not set a Category.
	const linkedInBatch =
		before.transferAccountId === null &&
		db
			.select({ id: transaction.transferTransactionId })
			.from(transaction)
			.where(eq(transaction.id, transactionId))
			.get()?.id != null;
	let payeeId = after.payee?.id ?? null;
	if (after.payee && payeeId === null) {
		// An earlier row in this batch may have created the Payee already.
		const { id: existing, name } = resolveRulePayeeName(
			catalog,
			after.payee.name,
		);
		payeeId = existing ?? generateId();
		if (!existing) {
			db.insert(payee).values({ id: payeeId, budgetId, name }).run();
			addCatalogPayee(catalog, { id: payeeId, name, autoCategoryId: null });
		}
	}
	db.update(transaction)
		.set({
			payeeId,
			...(linkedInBatch ? {} : { categoryId: after.categoryId }),
			memo: after.memo,
			isHidden: after.isHidden,
			reviewStatus: after.reviewStatus,
			reviewerId: after.reviewerId,
			attributedUserId: after.attributedUserId ?? null,
			...goalLinkColumns(goalLinkOf(after)),
			updatedAt: new Date(),
		})
		.where(eq(transaction.id, transactionId))
		.run();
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
			before.attributedUserId ?? null,
			after.attributedUserId ?? null,
		);
	}
	if (
		!linkedInBatch &&
		before.transferAccountId === null &&
		after.transferAccountId !== null
	) {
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
			after.transferAccountId,
			recorder,
		);
	}
}
