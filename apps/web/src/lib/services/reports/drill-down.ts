import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
	financialAccount,
	goal,
	payee,
	transaction,
	transactionSplit,
} from "@/db/schema";
import {
	countsInNetWorth,
	type Day,
	lastDayOfMonth,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import { goalLinkOf } from "@/lib/contracts/goals";
import type { TagReference } from "@/lib/contracts/ledger";
import type {
	ReportDrillDown,
	ReportDrillDownRow,
	ReportDrillDownTarget,
} from "@/lib/contracts/report-drill-down";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import { negateMinor } from "@/lib/currency";
import {
	type EffectiveLedgerLineItem,
	type LedgerCategoryMeta,
	type LedgerReadDb,
	loadBalanceLineItems,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { ServiceError } from "../payee-service";
import { loadTagsByOwnerId } from "../tag-service";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";
import { netSpendingByCategory } from "./spending-breakdown";

const PAGE_SIZE = 50;
/** Keeps ID lists under SQLite's variable limit. */
const ID_CHUNK_SIZE = 500;

export interface ReportDrillDownQuery {
	target: ReportDrillDownTarget;
	/** Lists only the rows whose text contains this; the total ignores it. */
	search: string;
	cursor: string | null;
}

/**
 * The ledger lines behind one report figure over an already-resolved range,
 * newest first.
 */
export function computeDrillDown(
	db: LedgerReadDb,
	budgetId: string,
	reportRange: ReportDateRange,
	filter: ReportFilter,
	targetFilter: ReportFilter,
	{ target, search, cursor }: ReportDrillDownQuery,
	today: Day,
): ReportDrillDown {
	const range =
		target.role === "net_worth"
			? monthToDate(target.month, today)
			: reportRange;
	const loadLines =
		target.role === "net_worth" ? balanceLines : incomeAndSpendingLines;
	const lines = loadLines(
		db,
		budgetId,
		range,
		filter,
		targetFilter,
		target,
	).sort((a, b) => comparePosition(positionOf(a), positionOf(b)));
	const sum = lines.reduce((total, { amount }) => total + amount, 0);
	const isSpending =
		target.role === "expense" || target.role === "net_spending";

	return {
		...range,
		total: isSpending ? negateMinor(sum) : sum,
		count: lines.length,
		...listLines(db, budgetId, lines, search, cursor),
	};
}

function monthToDate(month: Month, today: Day): ReportDateRange {
	const monthEnd = lastDayOfMonth(month);
	return {
		startDate: `${month}-01`,
		endDate: monthEnd < today ? monthEnd : today,
	};
}

/**
 * The ledger entries of the accounts a Net Worth point includes. `endDate` is
 * the point's day, so an account closed by then is left out.
 */
function balanceLines(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
	targetFilter: ReportFilter,
): EffectiveLedgerLineItem[] {
	const closed = new Set(
		db
			.select({
				id: financialAccount.id,
				closedDate: financialAccount.closedDate,
			})
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.all()
			.filter((account) => !countsInNetWorth(account, endDate))
			.map(({ id }) => id),
	);
	return loadBalanceLineItems(db, budgetId, startDate, endDate).filter(
		({ accountId }) =>
			!closed.has(accountId) &&
			filter.matchesAccountBalance(accountId) &&
			targetFilter.matchesAccountBalance(accountId),
	);
}

/**
 * The lines behind an income or spending figure. It loads, filters and
 * classifies lines exactly as the reports do, so their total is the figure.
 */
function incomeAndSpendingLines(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
	targetFilter: ReportFilter,
	{ role, month }: ReportDrillDownTarget,
): EffectiveLedgerLineItem[] {
	const { mode, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const reportLines = loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(filter.matchesLine);
	const spendingCategories =
		role === "net_spending"
			? netSpendingByCategory(reportLines, mode, categoryById, filter)
			: null;

	return reportLines.filter((line) => {
		if (month !== undefined && monthFromDay(line.date) !== month) {
			return false;
		}
		if (!targetFilter.matchesLine(line)) return false;
		const lineRole = classifyReportLine(line, mode, categoryById, filter);
		if (role === undefined) return lineRole !== "excluded";
		if (role === "income") return lineRole === "income";
		return (
			lineRole === "expense" &&
			(spendingCategories?.has(line.categoryId) ?? true)
		);
	});
}

/** The page of the already-sorted `lines` that match `search`, after `cursor`. */
function listLines(
	db: LedgerReadDb,
	budgetId: string,
	lines: EffectiveLedgerLineItem[],
	search: string,
	cursor: string | null,
): Pick<ReportDrillDown, "matchCount" | "rows" | "nextCursor"> {
	const { categoryById } = loadBudgetLedgerContext(db, budgetId);
	// Only a search needs the text of rows outside the page.
	const describe = (some: EffectiveLedgerLineItem[]) =>
		describeLines(db, budgetId, some, categoryById);
	const term = search.trim().toLowerCase();
	const matches = term
		? new Map(
				describe(lines)
					.filter((row) => rowContains(row, term))
					.map((row) => [row.id, row]),
			)
		: null;
	const listed = matches
		? lines.filter((line) => matches.has(lineId(line)))
		: lines;

	const after = cursor === null ? null : decodeCursor(cursor);
	const remaining = after
		? listed.filter((line) => comparePosition(positionOf(line), after) > 0)
		: listed;
	const page = remaining.slice(0, PAGE_SIZE);
	const last = page.at(-1);

	return {
		matchCount: listed.length,
		rows: matches
			? page.flatMap((line) => matches.get(lineId(line)) ?? [])
			: describe(page),
		nextCursor:
			last && remaining.length > page.length
				? encodeCursor(positionOf(last))
				: null,
	};
}

function lineId({ splitId, transactionId }: EffectiveLedgerLineItem): string {
	return splitId ?? transactionId;
}

/** Where a line is listed: by date, creation time and ID, then split line. */
const positionInput = z.tuple([z.string(), z.number(), z.string(), z.string()]);
type Position = z.infer<typeof positionInput>;

function positionOf(line: EffectiveLedgerLineItem): Position {
	return [
		line.date,
		line.createdAt.getTime(),
		line.transactionId,
		line.splitId ?? "",
	];
}

/** Newest transaction first, as in the Register; its split lines run forward. */
function comparePosition(a: Position, b: Position): number {
	const compare = <T extends string | number>(left: T, right: T) =>
		left < right ? -1 : left > right ? 1 : 0;
	return (
		compare(b[0], a[0]) ||
		compare(b[1], a[1]) ||
		compare(b[2], a[2]) ||
		compare(a[3], b[3])
	);
}

function encodeCursor(position: Position): string {
	return Buffer.from(JSON.stringify(position)).toString("base64url");
}

function decodeCursor(cursor: string): Position {
	try {
		return positionInput.parse(
			JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
		);
	} catch {
		throw new ServiceError(400, "Invalid pagination cursor");
	}
}

function rowContains(row: ReportDrillDownRow, term: string): boolean {
	return [
		row.payeeName,
		row.categoryName,
		row.accountName,
		row.memo,
		row.goalLink?.goalName,
		...row.tags.map(({ name }) => name),
	].some((text) => text?.toLowerCase().includes(term));
}

/** The rows for `lines`, in the same order. */
function describeLines(
	db: LedgerReadDb,
	budgetId: string,
	lines: EffectiveLedgerLineItem[],
	categoryById: Map<string, LedgerCategoryMeta>,
): ReportDrillDownRow[] {
	const transactionIds = [
		...new Set(lines.map(({ transactionId }) => transactionId)),
	];
	const splitIds = lines.flatMap(({ splitId }) => splitId ?? []);
	const accountNames = new Map(
		db
			.select({ id: financialAccount.id, name: financialAccount.name })
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, budgetId))
			.all()
			.map(({ id, name }) => [id, name]),
	);
	const payeeNames = new Map(
		inChunks(
			[...new Set(lines.flatMap(({ payeeId }) => payeeId ?? []))],
			(ids) =>
				db
					.select({ id: payee.id, name: payee.name })
					.from(payee)
					.where(inArray(payee.id, ids))
					.all(),
		).map(({ id, name }) => [id, name]),
	);
	const goalNames = new Map(
		db
			.select({ id: goal.id, name: goal.name })
			.from(goal)
			.where(eq(goal.budgetId, budgetId))
			.all()
			.map(({ id, name }) => [id, name]),
	);
	const goalLinkFor = (line: EffectiveLedgerLineItem) => {
		const link = goalLinkOf(line);
		const goalName = link && goalNames.get(link.goalId);
		return link && goalName ? { ...link, goalName } : null;
	};
	const parents = new Map(
		inChunks(transactionIds, (ids) =>
			db
				.select({
					id: transaction.id,
					memo: transaction.memo,
					reviewStatus: transaction.reviewStatus,
				})
				.from(transaction)
				.where(inArray(transaction.id, ids))
				.all(),
		).map((row) => [row.id, row]),
	);
	const splitMemos = new Map(
		inChunks(splitIds, (ids) =>
			db
				.select({ id: transactionSplit.id, memo: transactionSplit.memo })
				.from(transactionSplit)
				.where(inArray(transactionSplit.id, ids))
				.all(),
		).map(({ id, memo }) => [id, memo]),
	);
	const loadTags = (owner: "transaction" | "split", ownerIds: string[]) =>
		new Map(
			inChunks(ownerIds, (ids) => [...loadTagsByOwnerId(db, owner, ids)]),
		);
	const transactionTags = loadTags("transaction", transactionIds);
	const splitTags = loadTags("split", splitIds);

	return lines.map((line) => {
		const { transactionId, splitId } = line;
		const parent = parents.get(transactionId);
		const tags = new Map<string, TagReference>();
		for (const tag of [
			...(splitId === null ? [] : (splitTags.get(splitId) ?? [])),
			...(transactionTags.get(transactionId) ?? []),
		]) {
			tags.set(tag.id, tag);
		}
		return {
			id: lineId(line),
			transactionId,
			splitId,
			date: line.date,
			accountId: line.accountId,
			accountName: accountNames.get(line.accountId) ?? "",
			payeeName:
				line.payeeId === null ? null : (payeeNames.get(line.payeeId) ?? null),
			isTransfer: line.isTransfer,
			categoryName:
				line.categoryId === null
					? null
					: (categoryById.get(line.categoryId)?.name ?? null),
			memo:
				(splitId === null ? null : splitMemos.get(splitId)) ??
				parent?.memo ??
				null,
			amount: line.amount,
			goalLink: goalLinkFor(line),
			reviewStatus: parent?.reviewStatus ?? "reviewed",
			tags: [...tags.values()],
		};
	});
}

function inChunks<T>(ids: string[], load: (chunk: string[]) => T[]): T[] {
	const rows: T[] = [];
	for (let start = 0; start < ids.length; start += ID_CHUNK_SIZE) {
		rows.push(...load(ids.slice(start, start + ID_CHUNK_SIZE)));
	}
	return rows;
}
