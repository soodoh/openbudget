import { transactionSplitTag } from "@/db/schema";
import type { DbExecutor } from "./payee-service";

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
