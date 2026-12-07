import type { TagReference, TransactionDto } from "@/lib/contracts/ledger";
import type { TransactionRuleDraft } from "@/lib/contracts/transaction-rules";
import { TRANSACTION_RULE_NAME_MAX_LENGTH } from "@/lib/contracts/transaction-rules";

/**
 * A register edit on an imported row that a Quick Rule can repeat on future
 * imports. Each field is present only when the edit set it.
 */
export interface QuickRuleSource {
	transactionId: string;
	originalStatement: string;
	payee?: { id: string; name: string };
	category?: { id: string; name: string };
	tags?: TagReference[];
	memo?: string;
}

/** Which of the edited fields the Quick Rule applies. */
export interface QuickRuleApply {
	payee: boolean;
	category: boolean;
	tags: boolean;
	memo: boolean;
}

/**
 * The stable part of a bank statement, without trailing store numbers or
 * order codes: "SQ *BLUE BOTTLE 0423" → "SQ *BLUE BOTTLE".
 */
export function suggestStatementToken(statement: string): string {
	const token = statement
		.replace(/\s*#\d+\b/g, "")
		.replace(/\*[A-Z0-9]+$/i, "")
		.replace(/\s+\d{4,}$/, "")
		.trim();
	return token || statement.trim();
}

/**
 * What a saved register edit offers to a Quick Rule, or `null` when the row
 * has no Original Statement or the edit changed nothing a rule can apply.
 */
export function quickRuleSource(
	before: TransactionDto,
	after: TransactionDto,
): QuickRuleSource | null {
	if (!after.originalStatement) return null;
	const source: QuickRuleSource = {
		transactionId: after.id,
		originalStatement: after.originalStatement,
	};
	if (after.payeeId && after.payeeName && after.payeeId !== before.payeeId)
		source.payee = { id: after.payeeId, name: after.payeeName };
	if (
		after.categoryId &&
		after.categoryName &&
		after.categoryId !== before.categoryId
	)
		source.category = { id: after.categoryId, name: after.categoryName };
	const tagKey = (tags: TagReference[]) =>
		tags
			.map((tag) => tag.id)
			.sort()
			.join();
	if (after.tags.length > 0 && tagKey(after.tags) !== tagKey(before.tags))
		source.tags = after.tags;
	const memo = after.memo?.trim();
	if (memo && memo !== before.memo?.trim()) source.memo = memo;
	const offered = source.payee || source.category || source.tags || source.memo;
	return offered ? source : null;
}

/** The Transaction Rule a Quick Rule saves: one Original Statement match. */
export function quickRuleDraft(
	source: QuickRuleSource,
	{ statementText, apply }: { statementText: string; apply: QuickRuleApply },
): TransactionRuleDraft {
	const value = statementText.trim();
	const actions: TransactionRuleDraft["actions"] = {
		classification:
			apply.category && source.category
				? { type: "setCategory", categoryId: source.category.id }
				: { type: "unchanged" },
		addTagIds:
			apply.tags && source.tags ? source.tags.map((tag) => tag.id) : [],
		removeTagIds: [],
	};
	if (apply.payee && source.payee) actions.setPayeeId = source.payee.id;
	if (apply.memo && source.memo)
		actions.setMemo = { mode: "replace", text: source.memo };
	return {
		name: `Quick Rule: ${value}`.slice(0, TRANSACTION_RULE_NAME_MAX_LENGTH),
		enabled: true,
		stopProcessing: false,
		conditions: [
			{
				field: "originalStatement",
				enabled: true,
				operator: "contains",
				value,
			},
		],
		actions,
	};
}
