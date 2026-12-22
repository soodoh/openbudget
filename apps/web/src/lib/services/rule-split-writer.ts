import { transactionSplit } from "@/db/schema";
import { goalLinkOf } from "@/lib/contracts/goals";
import { generateId } from "@/lib/id";
import { goalLinkColumns } from "@/lib/services/goal-links";
import type { DbExecutor } from "@/lib/services/payee-service";
import type { RuleSplitLine } from "@/lib/services/rule-engine-service";
import { insertSplitTags } from "@/lib/services/transaction-split-persistence";

/**
 * Writes the lines an Auto-Split rule gave a row that had none. The caller
 * clears the row's own Category. Lines display by creation time then ID, so
 * IDs are allocated in order to keep the rule's line order.
 */
export function writeRuleSplitLines(
	db: DbExecutor,
	transactionId: string,
	lines: readonly RuleSplitLine[],
	/** The parent's Member Attribution, which lines without an override inherit. */
	attributedUserId: string | null = null,
): void {
	if (lines.length === 0) return;
	const now = new Date();
	const splitIds = lines.map(() => generateId()).sort();
	db.insert(transactionSplit)
		.values(
			lines.map((line, index) => ({
				id: splitIds[index],
				transactionId,
				categoryId: line.categoryId,
				payeeId: line.payee?.id ?? null,
				amount: line.amount,
				memo: line.memo,
				attributedUserId:
					line.attributedUserId !== undefined
						? line.attributedUserId
						: attributedUserId,
				...goalLinkColumns(goalLinkOf(line)),
				createdAt: now,
				updatedAt: now,
			})),
		)
		.run();
	insertSplitTags(
		db,
		lines.map((line, index) => ({ id: splitIds[index], tagIds: line.tagIds })),
	);
}
