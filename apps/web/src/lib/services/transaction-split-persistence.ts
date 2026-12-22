import { transactionSplitTag } from "@/db/schema";
import type { AccountType, Day, Minor } from "@/lib/contracts/common";
import type { DbExecutor } from "./payee-service";

export function newSplitCounterpart({
	parent,
	destination,
	categoryAccountId,
	line,
}: {
	parent: { id: string; date: Day };
	destination: {
		id: string;
		type: AccountType;
		attributedUserId?: string | null;
	};
	categoryAccountId: string | undefined;
	line: { amount: Minor; categoryId: string | null; memo?: string | null };
}) {
	return {
		accountId: destination.id,
		date: parent.date,
		amount: -line.amount,
		transferTransactionId: parent.id,
		categoryId: categoryAccountId === destination.id ? line.categoryId : null,
		memo: line.memo ?? null,
		cleared: destination.type === "cash",
		attributedUserId: destination.attributedUserId ?? null,
	};
}

export function insertSplitTags(
	db: DbExecutor,
	lines: { id: string; tagIds: string[] }[],
) {
	const placements = lines.flatMap(({ id, tagIds }) =>
		[...new Set(tagIds)].map((tagId) => ({ splitId: id, tagId })),
	);
	if (placements.length)
		db.insert(transactionSplitTag).values(placements).run();
}
