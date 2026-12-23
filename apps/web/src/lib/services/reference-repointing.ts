import { eq, inArray } from "drizzle-orm";
import {
	category,
	categoryGroup,
	goalLiabilityLink,
	savedReport,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
	transactionRule,
	transactionSplit,
} from "@/db/schema";
import { foldPayeeName } from "@/lib/contracts/common";
import { isForecastExpenseGroup } from "@/lib/contracts/forecast";
import {
	mapReportFilterReferences,
	type ReportFilterIdField,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import { movePairings } from "@/lib/services/loan-category-pairing";
import { PAYEE_FOREIGN_KEY_KINDS } from "@/lib/services/payee-references";
import type { DbExecutor } from "@/lib/services/payee-service";
import { mapRuleReferences } from "@/lib/transaction-rule-references";

export type RepointableKind = "category" | "payee";

/** The ledger tables whose `categoryId` follows a reassigned Category. */
const CATEGORY_FOREIGN_KEY_TABLES = [
	transaction,
	transactionSplit,
	scheduledTransaction,
	scheduledTransactionSplit,
] as const;

const REPORT_FILTER_FIELDS = {
	category: "categoryIds",
	payee: "payeeIds",
} as const satisfies Record<RepointableKind, ReportFilterIdField>;

/**
 * Moves the Category that also pays a **Pay Down** Goal's liability. Only an
 * expense Category can, so for any other survivor the links stay behind and
 * lose their Category when it is deleted.
 */
function repointLiabilityLinks(
	tx: DbExecutor,
	replacedIds: string[],
	survivorId: string,
): void {
	const survivor = tx
		.select({ kind: categoryGroup.kind })
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(category.id, survivorId))
		.get();
	if (!survivor || !isForecastExpenseGroup(survivor.kind)) return;
	tx.update(goalLiabilityLink)
		.set({ expenseCategoryId: survivorId })
		.where(inArray(goalLiabilityLink.expenseCategoryId, replacedIds))
		.run();
}

function repointColumns(
	tx: DbExecutor,
	kind: RepointableKind,
	replacedIds: string[],
	survivorId: string,
): void {
	if (kind === "payee") {
		for (const { table, column } of PAYEE_FOREIGN_KEY_KINDS) {
			tx.update(table)
				.set({ payeeId: survivorId })
				.where(inArray(column, replacedIds))
				.run();
		}
		return;
	}
	for (const table of CATEGORY_FOREIGN_KEY_TABLES) {
		tx.update(table)
			.set({ categoryId: survivorId })
			.where(inArray(table.categoryId, replacedIds))
			.run();
	}
	repointLiabilityLinks(tx, replacedIds, survivorId);
	movePairings(tx, replacedIds, survivorId);
}

function repointRules(
	tx: DbExecutor,
	budgetId: string,
	kind: RepointableKind,
	replaced: readonly { id: string; name: string }[],
	survivorId: string,
): void {
	const replacedIds = new Set(replaced.map(({ id }) => id));
	// Set Payee can name its Payee instead of holding an ID.
	const replacedPayeeNames = new Set(
		kind === "payee" ? replaced.map(({ name }) => foldPayeeName(name)) : [],
	);
	for (const rule of tx
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all()) {
		let changed = false;
		const { conditions, actions } = mapRuleReferences(rule, (reference) => {
			if (reference.kind !== kind || !replacedIds.has(reference.id)) {
				return reference.id;
			}
			changed = true;
			return survivorId;
		});
		if (
			actions.setPayeeName !== undefined &&
			replacedPayeeNames.has(foldPayeeName(actions.setPayeeName))
		) {
			changed = true;
			delete actions.setPayeeName;
			actions.setPayeeId = survivorId;
		}
		if (!changed) continue;
		tx.update(transactionRule)
			.set({ conditions, actions, updatedAt: new Date() })
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}

function repointSavedReports(
	tx: DbExecutor,
	budgetId: string,
	kind: RepointableKind,
	replacedIds: ReadonlySet<string>,
	survivorId: string,
): void {
	const repointedField = REPORT_FILTER_FIELDS[kind];
	for (const report of tx
		.select({ id: savedReport.id, filters: savedReport.filters })
		.from(savedReport)
		.where(eq(savedReport.budgetId, budgetId))
		.all()) {
		let changed = false;
		const { filters } = mapReportFilterReferences(
			reportFiltersInput.parse(report.filters),
			(field, id) => {
				if (field !== repointedField || !replacedIds.has(id)) return id;
				changed = true;
				return survivorId;
			},
		);
		if (!changed) continue;
		tx.update(savedReport)
			.set({ filters })
			.where(eq(savedReport.id, report.id))
			.run();
	}
}

/**
 * Points every reference in the Budget from the `replaced` rows to `survivorId`:
 * ledger, schedule, Goal liability and loan pairing foreign keys, Transaction
 * Rules and Saved Report filters. Rules and reports that name no replaced row are not written.
 *
 * Call inside the transaction that then deletes the replaced rows: the foreign
 * keys are ON DELETE SET NULL, so deleting first loses them. The caller checks
 * that every row belongs to the Budget and that the survivor is not replaced.
 *
 * `reference-repointing.test.ts` fails when the schema gains a reference that is
 * neither repointed here nor excluded there with a reason.
 */
export function repointReferences(
	tx: DbExecutor,
	budgetId: string,
	kind: RepointableKind,
	replaced: readonly { id: string; name: string }[],
	survivorId: string,
): void {
	if (replaced.length === 0) return;
	const replacedIds = replaced.map(({ id }) => id);
	repointColumns(tx, kind, replacedIds, survivorId);
	repointRules(tx, budgetId, kind, replaced, survivorId);
	repointSavedReports(tx, budgetId, kind, new Set(replacedIds), survivorId);
}
