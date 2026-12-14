import type { BudgetMoveKind, Month } from "./common";

export interface BudgetMove {
	id: string;
	sourceCategoryId: string | null;
	sourceCategoryName: string | null;
	targetCategoryId: string | null;
	targetCategoryName: string | null;
	amount: number;
}

export interface BudgetMoveBatch {
	budgetId: string;
	batchId: string;
	month: Month;
	kind: BudgetMoveKind;
	actorUserId: string;
	actorNameSnapshot: string;
	actorImage: string | null;
	/** The Personal Access Token that made the move over `/api/v1`; null in the web app. */
	sourceTokenId: string | null;
	sourceTokenName: string | null;
	createdAt: string;
	moves: BudgetMove[];
}
