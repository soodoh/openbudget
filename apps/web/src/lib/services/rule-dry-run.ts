import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	financialAccount,
	transaction,
	transactionSplit,
	transactionTag,
} from "@/db/schema";
import type { TransactionRuleDefinition } from "@/lib/contracts/transaction-rules";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	type BudgetRuleSet,
	evaluateTransactionRules,
	loadBudgetRuleSet,
	type RuleEvaluation,
	type RuleSubject,
} from "@/lib/services/rule-engine-service";

/** An existing ledger row and what the cascade would do to it. */
export interface RuleDryRunRow {
	transactionId: string;
	date: string;
	reconciled: boolean;
	/** `updatedAt` in ms, for rejecting a stale preview at apply time. */
	version: number;
	evaluation: RuleEvaluation;
}

export interface RuleDryRunOptions {
	/**
	 * Rules to run instead of the Budget's saved ones, such as an editor draft
	 * in place of its saved rule, or a single rule for a retroactive apply.
	 */
	rules?: readonly TransactionRuleDefinition[];
}

/**
 * Runs the Transaction Rule cascade over every existing ledger row in the
 * Budget without saving anything. Matches counts, the editor preview, and
 * retroactive apply all read this.
 */
export function dryRunTransactionRules(
	db: DbExecutor,
	budgetId: string,
	options: RuleDryRunOptions = {},
): RuleDryRunRow[] {
	const ruleSet = loadBudgetRuleSet(db, budgetId);
	const rules = options.rules ?? ruleSet.rules;
	return loadRuleSubjects(db, budgetId, ruleSet).map(({ subject, ...row }) => ({
		...row,
		evaluation: evaluateTransactionRules(subject, rules, ruleSet.catalog),
	}));
}

/** How many rows each rule matched in a dry run; every rule gets an entry. */
export function countRuleMatches(
	rows: readonly RuleDryRunRow[],
	rules: readonly Pick<TransactionRuleDefinition, "id">[],
): Record<string, number> {
	const counts = Object.fromEntries(rules.map(({ id }) => [id, 0]));
	for (const row of rows) {
		for (const ruleId of row.evaluation.matchedRuleIds) {
			counts[ruleId] = (counts[ruleId] ?? 0) + 1;
		}
	}
	return counts;
}

function loadRuleSubjects(
	db: DbExecutor,
	budgetId: string,
	ruleSet: BudgetRuleSet,
): (Omit<RuleDryRunRow, "evaluation"> & { subject: RuleSubject })[] {
	const counterpart = alias(transaction, "rule_counterpart");
	const rows = db
		.select({
			id: transaction.id,
			date: transaction.date,
			accountId: transaction.accountId,
			amount: transaction.amount,
			payeeId: transaction.payeeId,
			categoryId: transaction.categoryId,
			memo: transaction.memo,
			originalStatement: transaction.originalStatement,
			reconciled: transaction.reconciled,
			reviewStatus: transaction.reviewStatus,
			reviewerId: transaction.reviewerId,
			attributedUserId: transaction.attributedUserId,
			goalId: transaction.goalId,
			goalLinkKind: transaction.goalLinkKind,
			entryKind: transaction.entryKind,
			isHidden: transaction.isHidden,
			updatedAt: transaction.updatedAt,
			transferAccountId: counterpart.accountId,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.leftJoin(
			counterpart,
			eq(transaction.transferTransactionId, counterpart.id),
		)
		.where(eq(financialAccount.budgetId, budgetId))
		.all();

	const tagIdsByTransaction = new Map<string, string[]>();
	for (const { transactionId, tagId } of db
		.select({
			transactionId: transactionTag.transactionId,
			tagId: transactionTag.tagId,
		})
		.from(transactionTag)
		.innerJoin(transaction, eq(transactionTag.transactionId, transaction.id))
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.where(eq(financialAccount.budgetId, budgetId))
		.all()) {
		const list = tagIdsByTransaction.get(transactionId) ?? [];
		list.push(tagId);
		tagIdsByTransaction.set(transactionId, list);
	}

	const splitTransactionIds = new Set(
		db
			.selectDistinct({ id: transactionSplit.transactionId })
			.from(transactionSplit)
			.innerJoin(
				transaction,
				eq(transactionSplit.transactionId, transaction.id),
			)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.all()
			.map(({ id }) => id),
	);

	return rows.map((row) => {
		const payee = row.payeeId
			? ruleSet.catalog.payeesById.get(row.payeeId)
			: undefined;
		return {
			transactionId: row.id,
			date: row.date,
			reconciled: row.reconciled,
			version: row.updatedAt.getTime(),
			subject: {
				accountId: row.accountId,
				amount: row.amount,
				originalStatement: row.originalStatement,
				payee: payee ? { id: payee.id, name: payee.name } : null,
				categoryId: row.categoryId,
				isSplit: splitTransactionIds.has(row.id),
				transferAccountId: row.transferAccountId,
				memo: row.memo,
				tagIds: tagIdsByTransaction.get(row.id) ?? [],
				isHidden: row.isHidden,
				reviewStatus: row.reviewStatus,
				reviewerId: row.reviewerId,
				attributedUserId: row.attributedUserId,
				goalId: row.goalId,
				goalLinkKind: row.goalLinkKind,
				entryKind: row.entryKind,
			},
		};
	});
}
