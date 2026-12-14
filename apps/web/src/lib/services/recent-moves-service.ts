import { and, desc, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { budgetMember, budgetMoveLog, category, user } from "@/db/schema";
import type { BudgetMoveKind, Month } from "../contracts/common";
import type { BudgetMove, BudgetMoveBatch } from "../contracts/recent-moves";
import { generateId } from "../id";
import {
	type DbExecutor,
	type LedgerDb,
	requireWriteRole,
	ServiceError,
} from "./payee-service";

function requireMember(db: DbExecutor, budgetId: string, userId: string) {
	const member = db
		.select({ role: budgetMember.role, name: user.name })
		.from(budgetMember)
		.innerJoin(user, eq(budgetMember.userId, user.id))
		.where(
			and(eq(budgetMember.budgetId, budgetId), eq(budgetMember.userId, userId)),
		)
		.get();
	if (!member) throw new ServiceError(403, "Forbidden");
	return member;
}

/**
 * What made a move other than the member in the web app: a Personal Access
 * Token over `/api/v1`. The move is still attributed to the token's owner.
 */
export interface BudgetMoveSource {
	tokenId: string;
	tokenName: string;
}

export function startBudgetMoveBatch(
	tx: Parameters<Parameters<LedgerDb["transaction"]>[0]>[0],
	budgetId: string,
	month: Month,
	kind: BudgetMoveKind,
	actorUserId: string,
	source?: BudgetMoveSource,
) {
	const { role, name } = requireMember(tx, budgetId, actorUserId);
	requireWriteRole(role === "owner" || role === "editor" ? role : "viewer");
	const batch = {
		budgetId,
		month,
		kind,
		actorUserId,
		actorNameSnapshot: name,
		sourceTokenId: source?.tokenId ?? null,
		sourceTokenName: source?.tokenName ?? null,
		batchId: generateId(),
		createdAt: new Date(),
	};

	function recordMove(
		sourceCategoryId: string | null,
		targetCategoryId: string | null,
		amount: number,
	) {
		tx.insert(budgetMoveLog)
			.values({
				...batch,
				id: generateId(),
				sourceCategoryId,
				targetCategoryId,
				amount,
			})
			.run();
	}

	function recordAssignment(categoryId: string, before: number, after: number) {
		if (after > before) recordMove(null, categoryId, after - before);
		if (after < before) recordMove(categoryId, null, before - after);
	}

	return { recordMove, recordAssignment };
}

export class RecentMovesService {
	constructor(private readonly db: LedgerDb) {}

	list(
		budgetId: string,
		userId: string,
		categoryId?: string,
	): BudgetMoveBatch[] {
		requireMember(this.db, budgetId, userId);
		const source = alias(category, "source_category");
		const target = alias(category, "target_category");
		const rows = this.db
			.select({
				entry: budgetMoveLog,
				actorImage: user.image,
				sourceCategoryName: source.name,
				targetCategoryName: target.name,
			})
			.from(budgetMoveLog)
			.leftJoin(user, eq(user.id, budgetMoveLog.actorUserId))
			.leftJoin(source, eq(source.id, budgetMoveLog.sourceCategoryId))
			.leftJoin(target, eq(target.id, budgetMoveLog.targetCategoryId))
			.where(
				and(
					eq(budgetMoveLog.budgetId, budgetId),
					categoryId === undefined
						? undefined
						: or(
								eq(budgetMoveLog.sourceCategoryId, categoryId),
								eq(budgetMoveLog.targetCategoryId, categoryId),
							),
				),
			)
			.orderBy(desc(budgetMoveLog.createdAt), desc(sql`${budgetMoveLog}.rowid`))
			.all();
		const batches = new Map<string, BudgetMoveBatch>();
		for (const {
			entry,
			actorImage,
			sourceCategoryName,
			targetCategoryName,
		} of rows) {
			const {
				id,
				batchId,
				month,
				kind,
				actorUserId,
				actorNameSnapshot,
				sourceTokenId,
				sourceTokenName,
				createdAt,
				sourceCategoryId,
				targetCategoryId,
				amount,
			} = entry;
			const move: BudgetMove = {
				id,
				sourceCategoryId,
				sourceCategoryName,
				targetCategoryId,
				targetCategoryName,
				amount,
			};
			const batch = batches.get(batchId);
			if (batch) batch.moves.push(move);
			else
				batches.set(batchId, {
					budgetId,
					batchId,
					month,
					kind,
					actorUserId,
					actorNameSnapshot,
					actorImage,
					sourceTokenId,
					sourceTokenName,
					createdAt: createdAt.toISOString(),
					moves: [move],
				});
		}
		return [...batches.values()];
	}
}
