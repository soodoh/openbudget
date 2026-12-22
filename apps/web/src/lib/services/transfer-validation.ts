import {
	BUDGET_MODE_LABELS,
	crossBoundaryTransferRequiresCategory,
	isCrossBoundaryTransfer,
} from "../contracts/common";
import { type DbExecutor, requireBudget, ServiceError } from "./payee-service";

const CROSS_BOUNDARY_CATEGORY_REQUIRED = `Cross-boundary transfers between Budget Accounts and Tracking, Investment or Loan Accounts require a category in ${BUDGET_MODE_LABELS.zero_based}`;

export function requireCrossBoundaryCategory(
	db: DbExecutor,
	budgetId: string,
	categoryId: string | null,
) {
	if (categoryId !== null) return;
	if (crossBoundaryTransferRequiresCategory(requireBudget(db, budgetId).mode)) {
		throw new ServiceError(422, CROSS_BOUNDARY_CATEGORY_REQUIRED);
	}
}

export function transferCategoryAccountId(
	account: { id: string; onBudget: boolean },
	destination: { id: string; onBudget: boolean },
) {
	if (account.id === destination.id)
		throw new ServiceError(400, "Transfer accounts must be distinct");
	if (isCrossBoundaryTransfer(account, destination))
		return account.onBudget ? account.id : destination.id;
}
