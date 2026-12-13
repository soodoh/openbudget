import { and, asc, eq, inArray, max } from "drizzle-orm";
import { payee, transactionRule } from "@/db/schema";
import { autoSplitRuleIssues } from "@/lib/auto-split";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	type CreateTransactionRuleInput,
	createTransactionRuleInput,
	type PreviewTransactionRuleInput,
	previewTransactionRuleInput,
	type ReorderTransactionRulesInput,
	type RuleActions,
	type RuleCondition,
	type RulePreviewSnapshot,
	reorderTransactionRulesInput,
	type TransactionRuleDefinition,
	type TransactionRuleDto,
	type TransactionRulePreview,
	type TransactionRulePreviewRow,
	type TransactionXRay,
	type TransactionXRayInput,
	transactionXRayInput,
	type UpdateTransactionRuleInput,
	updateTransactionRuleInput,
} from "@/lib/contracts/transaction-rules";
import { generateId } from "@/lib/id";
import {
	requireAccount,
	requireOpenAccounts,
} from "@/lib/services/account-service";
import { requireAttributionMember } from "@/lib/services/member-attribution";
import {
	type DbExecutor,
	ledgerInput,
	requireBudget,
	requireCategories,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import {
	countRuleMatches,
	dryRunTransactionRules,
	type RuleDryRunRow,
} from "@/lib/services/rule-dry-run";
import {
	loadBudgetRuleSet,
	type RuleEngineCatalog,
	type RuleEvaluation,
	type RuleSubject,
	resolveRulePayeeName,
} from "@/lib/services/rule-engine-service";
import { planTransferCounterpart } from "@/lib/services/rule-transfer-counterpart";
import { requireTags } from "@/lib/services/tag-service";
import { requireReviewer } from "@/lib/services/transaction-service";
import {
	listRuleReferences,
	mapRuleReferences,
	type RuleReferenceKind,
	type RuleReferenceSite,
} from "@/lib/transaction-rule-references";

type RuleRow = typeof transactionRule.$inferSelect;

function toDto(row: RuleRow): TransactionRuleDto {
	return {
		id: row.id,
		budgetId: row.budgetId,
		name: row.name,
		priority: row.priority,
		enabled: row.enabled,
		stopProcessing: row.stopProcessing,
		conditions: row.conditions,
		actions: row.actions,
		hasWarning: row.hasWarning,
		warningMessage: row.warningMessage,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

/**
 * Actions and criteria whose behavior has not shipped yet. Each later ticket
 * removes its entry when the engine learns to apply it.
 */
function rejectUnavailable(actions: RuleActions) {
	const unavailable = [actions.linkGoalId !== undefined && "Link to Goal"].find(
		Boolean,
	);
	if (unavailable) {
		throw new ServiceError(
			422,
			`${unavailable} Transaction Rules are not available yet`,
		);
	}
}

/** Blocks an Auto-Split whose lines don't add up for the rule's conditions. */
function requireValidAutoSplit(
	conditions: RuleCondition[],
	actions: RuleActions,
) {
	const [error] = autoSplitRuleIssues(
		conditions,
		actions.classification,
	).errors;
	if (error) throw new ServiceError(422, error);
}

function requirePayees(db: DbExecutor, budgetId: string, ids: string[]) {
	const distinct = [...new Set(ids)];
	if (
		distinct.length &&
		db
			.select({ id: payee.id })
			.from(payee)
			.where(and(eq(payee.budgetId, budgetId), inArray(payee.id, distinct)))
			.all().length !== distinct.length
	) {
		throw new ServiceError(404, "Payee not found");
	}
}

/** Rejects a rule naming a Payee, Category, Tag, Account, or Reviewer outside the Budget. */
function requireRuleReferences(
	db: DbExecutor,
	budgetId: string,
	conditions: RuleCondition[],
	actions: RuleActions,
) {
	const references = listRuleReferences({ conditions, actions });
	const ids = (kind: RuleReferenceKind, site?: RuleReferenceSite) => [
		...new Set(
			references
				.filter((ref) => ref.kind === kind && (!site || ref.site === site))
				.map((ref) => ref.id),
		),
	];
	requirePayees(db, budgetId, ids("payee"));
	requireCategories(db, budgetId, ids("category"));
	requireTags(db, budgetId, ids("tag"));
	// A transfer target must be open; an Account criterion may name a closed one.
	requireOpenAccounts(db, budgetId, ids("account", "action"));
	for (const accountId of ids("account", "condition")) {
		requireAccount(db, budgetId, accountId);
	}
	for (const reviewerId of ids("reviewer")) {
		requireReviewer(db, budgetId, reviewerId);
	}
	for (const userId of ids("memberAttribution")) {
		requireAttributionMember(db, budgetId, userId);
	}
}

/**
 * Falls the Budget's rules back off a member and flags them so Needs
 * Attention lists them until they are fixed. A member who left the Budget
 * (`removed`) loses both kinds of reference; a member demoted to Viewer
 * (`demoted`) can still hold Member Attribution, so only Reviewer references
 * go. A Reviewer becomes Anyone and a Member Attribution becomes Shared. A
 * criterion that named only that member is dropped, which would widen the
 * rule, so such a rule is switched off.
 */
export function fallBackRulesNamingMember(
	db: DbExecutor,
	budgetId: string,
	member: { userId: string; name: string },
	change: "removed" | "demoted",
) {
	const kinds: RuleReferenceKind[] =
		change === "removed" ? ["reviewer", "memberAttribution"] : ["reviewer"];
	const warning =
		change === "removed"
			? `Member "${member.name}" was removed from this Budget.`
			: `Member "${member.name}" is now a Viewer and cannot be a Reviewer.`;
	for (const rule of db
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all()) {
		const names = listRuleReferences(rule).some(
			(ref) => kinds.includes(ref.kind) && ref.id === member.userId,
		);
		if (!names) continue;
		const next = mapRuleReferences(rule, (ref) =>
			kinds.includes(ref.kind) && ref.id === member.userId ? null : ref.id,
		);
		const widened = next.conditions.length < rule.conditions.length;
		db.update(transactionRule)
			.set({
				conditions: next.conditions,
				actions: next.actions,
				...(widened && { enabled: false }),
				hasWarning: true,
				warningMessage: [
					rule.warningMessage,
					warning,
					widened && "The rule is off because its criteria named this member.",
				]
					.filter(Boolean)
					.join(" "),
				updatedAt: new Date(),
			})
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}

/** Stands in for an unsaved rule's ID during a preview. */
const DRAFT_RULE_ID = "__draft__";
/** Preview cards shown at most; `total` still counts every match. */
const PREVIEW_ROW_LIMIT = 50;
const FIRED_STATUSES: ReadonlySet<string> = new Set([
	"matched",
	"stopped_chain",
	"already_split_guarded",
	"transfer_category_skipped",
]);

function previewSnapshot(subject: RuleSubject): RulePreviewSnapshot {
	return {
		accountId: subject.accountId,
		amount: subject.amount,
		payeeName: subject.payee?.name ?? null,
		categoryId: subject.categoryId,
		isSplit: subject.isSplit,
		transferAccountId: subject.transferAccountId,
		memo: subject.memo,
		tagIds: [...subject.tagIds],
		isHidden: subject.isHidden,
		reviewStatus: subject.reviewStatus,
		reviewerId: subject.reviewerId,
		attributedUserId: subject.attributedUserId ?? null,
		...(subject.splitLines && {
			splitLines: subject.splitLines.map(({ payee, ...line }) => ({
				...line,
				payeeName: payee?.name ?? null,
				tagIds: [...line.tagIds],
			})),
		}),
	};
}

function previewRow(
	db: DbExecutor,
	row: RuleDryRunRow,
	draftId: string,
	savedDraftId: string | null,
): TransactionRulePreviewRow {
	const { before, after, steps } = row.evaluation;
	return {
		transferCounterpart:
			before.transferAccountId === null && after.transferAccountId !== null
				? planTransferCounterpart(
						db,
						{ id: row.transactionId, date: row.date, amount: before.amount },
						after.transferAccountId,
					)
				: null,
		transactionId: row.transactionId,
		date: row.date,
		originalStatement: before.originalStatement,
		reconciled: row.reconciled,
		alreadySplit: before.isSplit,
		before: previewSnapshot(before),
		after: previewSnapshot(after),
		firedRules: steps.flatMap((step, index) =>
			FIRED_STATUSES.has(step.status)
				? [
						{
							ruleId: step.ruleId === draftId ? savedDraftId : step.ruleId,
							ruleName: step.ruleName,
							order: index + 1,
							isDraft: step.ruleId === draftId,
							stopped: step.status === "stopped_chain",
						},
					]
				: [],
		),
	};
}

function xrayResult(
	evaluation: RuleEvaluation,
	catalog: RuleEngineCatalog,
	row: Pick<TransactionXRay, "transactionId" | "date" | "reconciled">,
): TransactionXRay {
	const { before, after, steps, fallback } = evaluation;
	const orderById = new Map(steps.map((step, index) => [step.ruleId, index]));
	return {
		...row,
		originalStatement: before.originalStatement,
		alreadySplit: before.isSplit,
		entryKind: before.entryKind,
		before: previewSnapshot(before),
		after: previewSnapshot(after),
		steps: steps.map((step, index) => ({
			ruleId: step.ruleId,
			ruleName: step.ruleName,
			order: index + 1,
			status: step.status,
			haltedByRuleName: step.haltedByRuleName,
			haltedByOrder:
				step.haltedByRuleId === null
					? null
					: (orderById.get(step.haltedByRuleId) ?? 0) + 1,
			guards: step.guards,
			failedCondition:
				step.failedConditionIndex === null
					? null
					: step.failedConditionIndex + 1,
		})),
		fallback:
			fallback.status === "applied"
				? {
						status: "applied",
						payeeName:
							catalog.payeesById.get(fallback.payeeId)?.name ??
							after.payee?.name ??
							"",
						categoryId: fallback.categoryId,
					}
				: fallback,
	};
}

/** Puts `id` at `position` among `ids`, clamped to the end. */
function insertAt(ids: readonly string[], id: string, position: number) {
	const next = [...ids];
	next.splice(Math.min(position, next.length), 0, id);
	return next;
}

function applyRequestedOrder(orderedIds: string[], existingIds: string[]) {
	const remaining = new Set(existingIds);
	for (const id of orderedIds) {
		if (!remaining.delete(id)) {
			throw new ServiceError(
				400,
				"Reorder contains an unknown or duplicate Transaction Rule ID",
			);
		}
	}
	return [...orderedIds, ...remaining];
}

/** Owner and Editor manage a Budget's Transaction Rules; Viewers read them. */
export class TransactionRuleService {
	constructor(private readonly db: DbExecutor) {}

	private scope(budgetId: string, ruleId: string) {
		return and(
			eq(transactionRule.budgetId, budgetId),
			eq(transactionRule.id, ruleId),
		);
	}

	private listRows(db: DbExecutor, budgetId: string): TransactionRuleDto[] {
		return db
			.select()
			.from(transactionRule)
			.where(eq(transactionRule.budgetId, budgetId))
			.orderBy(asc(transactionRule.priority), asc(transactionRule.id))
			.all()
			.map(toDto);
	}

	/** Rules in cascade order. */
	list(budgetId: string): TransactionRuleDto[] {
		requireBudget(this.db, budgetId);
		return this.listRows(this.db, budgetId);
	}

	/**
	 * How many existing rows each rule matches when the full cascade runs, so a
	 * rule counts rows an earlier rule renamed into its conditions.
	 */
	matchCounts(budgetId: string): Record<string, number> {
		requireBudget(this.db, budgetId);
		return countRuleMatches(
			dryRunTransactionRules(this.db, budgetId),
			this.listRows(this.db, budgetId),
		);
	}

	private renumber(tx: DbExecutor, budgetId: string, orderedIds: string[]) {
		const now = new Date();
		orderedIds.forEach((id, priority) => {
			tx.update(transactionRule)
				.set({ priority, updatedAt: now })
				.where(this.scope(budgetId, id))
				.run();
		});
	}

	/**
	 * What a rule being edited would do to existing rows, evaluated at
	 * `position` in the full cascade so earlier rules' changes feed into it.
	 * Nothing is saved, so Viewers can preview too.
	 */
	preview(
		budgetId: string,
		draft: PreviewTransactionRuleInput,
	): TransactionRulePreview {
		const input = ledgerInput(previewTransactionRuleInput, draft);
		requireBudget(this.db, budgetId);
		const saved = this.listRows(this.db, budgetId).filter(
			(rule) => rule.id !== input.ruleId,
		);
		const draftId = input.ruleId ?? DRAFT_RULE_ID;
		const byId = new Map<string, TransactionRuleDefinition>(
			saved.map((rule) => [rule.id, rule]),
		);
		byId.set(draftId, { ...input.rule, id: draftId, priority: 0 });
		const cascade = insertAt(
			saved.map((rule) => rule.id),
			draftId,
			input.position,
		).flatMap((id, priority) => {
			const rule = byId.get(id);
			return rule ? [{ ...rule, priority }] : [];
		});
		const matched = dryRunTransactionRules(this.db, budgetId, {
			rules: cascade,
		})
			.filter((row) => row.evaluation.matchedRuleIds.includes(draftId))
			.sort(
				(a, b) =>
					b.date.localeCompare(a.date) ||
					a.transactionId.localeCompare(b.transactionId),
			);
		return {
			total: matched.length,
			rows: matched
				.slice(0, PREVIEW_ROW_LIMIT)
				.map((row) => previewRow(this.db, row, draftId, input.ruleId)),
		};
	}

	/**
	 * Transaction X-Ray: how the saved cascade treats one real ledger row or a
	 * Custom Sandbox row, step by step. Nothing is saved, so Viewers can use it.
	 */
	xray(budgetId: string, request: TransactionXRayInput): TransactionXRay {
		const input = ledgerInput(transactionXRayInput, request);
		requireBudget(this.db, budgetId);
		if (input.source === "transaction") {
			const row = dryRunTransactionRules(this.db, budgetId).find(
				(entry) => entry.transactionId === input.transactionId,
			);
			if (!row) throw new ServiceError(404, "Transaction not found");
			const ruleSet = loadBudgetRuleSet(this.db, budgetId);
			return xrayResult(row.evaluation, ruleSet.catalog, {
				transactionId: row.transactionId,
				date: row.date,
				reconciled: row.reconciled,
			});
		}

		const sandbox = input.transaction;
		requireAccount(this.db, budgetId, sandbox.accountId);
		requireCategories(
			this.db,
			budgetId,
			sandbox.categoryId ? [sandbox.categoryId] : [],
		);
		requireTags(this.db, budgetId, sandbox.tagIds);
		const ruleSet = loadBudgetRuleSet(this.db, budgetId);
		const evaluation = ruleSet.evaluate({
			accountId: sandbox.accountId,
			amount: sandbox.amount,
			originalStatement: sandbox.originalStatement || null,
			payee: sandbox.payeeName
				? resolveRulePayeeName(ruleSet.catalog, sandbox.payeeName)
				: null,
			categoryId: sandbox.alreadySplit ? null : sandbox.categoryId,
			isSplit: sandbox.alreadySplit,
			transferAccountId: null,
			memo: sandbox.memo || null,
			tagIds: [...new Set(sandbox.tagIds)],
			isHidden: false,
			reviewStatus: "needs_review",
			reviewerId: null,
			entryKind: sandbox.entryKind,
		});
		return xrayResult(evaluation, ruleSet.catalog, {
			transactionId: null,
			date: null,
			reconciled: sandbox.reconciled,
		});
	}

	/** Adds the rule at `position` in the cascade, or at the bottom. */
	create(
		budgetId: string,
		draft: CreateTransactionRuleInput,
		actorRole: BudgetRole,
	): TransactionRuleDto {
		requireWriteRole(actorRole);
		const { position, ...input } = ledgerInput(
			createTransactionRuleInput,
			draft,
		);
		rejectUnavailable(input.actions);
		requireValidAutoSplit(input.conditions, input.actions);
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				requireRuleReferences(tx, budgetId, input.conditions, input.actions);
				const last = tx
					.select({ value: max(transactionRule.priority) })
					.from(transactionRule)
					.where(eq(transactionRule.budgetId, budgetId))
					.get();
				const row = tx
					.insert(transactionRule)
					.values({
						...input,
						id: generateId(),
						budgetId,
						priority: (last?.value ?? -1) + 1,
					})
					.returning()
					.get();
				if (position === undefined) return toDto(row);
				const otherIds = this.listRows(tx, budgetId)
					.map((rule) => rule.id)
					.filter((ruleId) => ruleId !== row.id);
				const order = insertAt(otherIds, row.id, position);
				this.renumber(tx, budgetId, order);
				return toDto({ ...row, priority: order.indexOf(row.id) });
			},
			{ behavior: "immediate" },
		);
	}

	update(
		budgetId: string,
		ruleId: string,
		draft: UpdateTransactionRuleInput,
		actorRole: BudgetRole,
	): TransactionRuleDto {
		requireWriteRole(actorRole);
		const input = ledgerInput(updateTransactionRuleInput, draft);
		return this.db.transaction(
			(tx) => {
				const existing = tx
					.select()
					.from(transactionRule)
					.where(this.scope(budgetId, ruleId))
					.get();
				if (!existing) {
					throw new ServiceError(404, "Transaction Rule not found");
				}
				const conditions = input.conditions ?? existing.conditions;
				const actions = input.actions ?? existing.actions;
				// Saving new conditions or actions re-validates every reference,
				// so it resolves a warning such as one left by Fresh Start.
				const resolvesWarning =
					input.conditions !== undefined || input.actions !== undefined;
				if (
					input.enabled === true &&
					!existing.enabled &&
					existing.hasWarning &&
					!resolvesWarning
				) {
					throw new ServiceError(
						422,
						`Fix and save this rule before turning it on. ${existing.warningMessage ?? ""}`.trim(),
					);
				}
				rejectUnavailable(actions);
				requireValidAutoSplit(conditions, actions);
				requireRuleReferences(tx, budgetId, conditions, actions);
				const row = tx
					.update(transactionRule)
					.set({
						...input,
						...(resolvesWarning && { hasWarning: false, warningMessage: null }),
						updatedAt: new Date(),
					})
					.where(this.scope(budgetId, ruleId))
					.returning()
					.get();
				return toDto(row);
			},
			{ behavior: "immediate" },
		);
	}

	delete(
		budgetId: string,
		ruleId: string,
		actorRole: BudgetRole,
	): { deletedRuleId: string } {
		requireWriteRole(actorRole);
		const deleted = this.db
			.delete(transactionRule)
			.where(this.scope(budgetId, ruleId))
			.returning({ id: transactionRule.id })
			.get();
		if (!deleted) throw new ServiceError(404, "Transaction Rule not found");
		return { deletedRuleId: deleted.id };
	}

	/** Sets the cascade order; rules left out keep their order after the listed ones. */
	reorder(
		budgetId: string,
		draft: ReorderTransactionRulesInput,
		actorRole: BudgetRole,
	): TransactionRuleDto[] {
		requireWriteRole(actorRole);
		const input = ledgerInput(reorderTransactionRulesInput, draft);
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				const nextOrder = applyRequestedOrder(
					input.orderedIds,
					this.listRows(tx, budgetId).map((rule) => rule.id),
				);
				this.renumber(tx, budgetId, nextOrder);
				return this.listRows(tx, budgetId);
			},
			{ behavior: "immediate" },
		);
	}
}
