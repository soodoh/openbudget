import { and, asc, eq, exists } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	category,
	categoryGroup,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionTag,
	transaction,
	transactionTag,
} from "../../db/schema";
import {
	type BudgetRole,
	type Day,
	isValidDay,
	isValidMinor,
	isValidScheduleFrequency,
	isValidScheduleStatus,
	type ScheduleStatus,
} from "../contracts/common";
import type { TagReference } from "../contracts/ledger";
import type {
	CreateScheduledInput,
	ScheduledTransactionDto,
	UpdateScheduledInput,
} from "../contracts/planning";
import { generateId } from "../id";
import { advanceScheduledDate } from "../planning/occurrences";
import { requireAccount } from "./account-service";
import {
	type LedgerDb,
	requireCategories,
	requireWriteRole,
	ServiceError,
} from "./payee-service";
import { loadTagsByOwnerId, requireTags } from "./tag-service";
import {
	requireCrossBoundaryCategory,
	transferCategoryAccountId,
} from "./transfer-validation";

type Db = LedgerDb;
type ScheduleValues = Required<Omit<CreateScheduledInput, "tagIds">> & {
	anchorDay: number;
};
type OccurrenceResult = { nextDate: Day | null; completed: boolean };
export type PostOccurrenceResult = OccurrenceResult & { transactionId: string };
export type SkipOccurrenceResult = OccurrenceResult;

function validateTagIds(tagIds: unknown): string[] | undefined {
	if (tagIds === undefined) return undefined;
	if (
		!Array.isArray(tagIds) ||
		tagIds.some((item) => typeof item !== "string" || item.length === 0)
	) {
		throw new ServiceError(400, "Invalid schedule");
	}
	return [...new Set(tagIds)];
}

function dayOfMonth(day: Day): number {
	return Number(day.slice(8));
}

export class ScheduledTransactionService {
	constructor(private db: Db) {}

	list(budgetId: string): ScheduledTransactionDto[] {
		const rows = selectSchedules(this.db, budgetId)
			.orderBy(asc(scheduledTransaction.nextDate))
			.all();
		return toDtos(this.db, rows);
	}

	create(
		budgetId: string,
		input: CreateScheduledInput,
		actorRole: BudgetRole = "editor",
	): ScheduledTransactionDto {
		requireWriteRole(actorRole);
		validateInput(input);
		const tagIds = validateTagIds(input.tagIds);
		const {
			accountId,
			transferAccountId = null,
			frequency,
			intervalDays = null,
			nextDate,
			endDate = null,
			autoPost = true,
			status = "active",
			amount,
			payeeId = null,
			categoryId = null,
			memo = null,
		} = input;
		const values: ScheduleValues = {
			accountId,
			transferAccountId,
			frequency,
			intervalDays,
			nextDate,
			endDate,
			anchorDay: isValidDay(nextDate) ? dayOfMonth(nextDate) : 0,
			autoPost,
			status,
			amount,
			payeeId,
			categoryId,
			memo,
		};
		validateValues(values);
		return this.db.transaction(
			(tx) => {
				const writeValues = normalizeScheduleTransfer(tx, budgetId, values);
				if (tagIds) requireTags(tx, budgetId, tagIds);
				const id = generateId();
				tx.insert(scheduledTransaction)
					.values({ id, ...writeValues })
					.run();
				if (tagIds && tagIds.length > 0) {
					tx.insert(scheduledTransactionTag)
						.values(
							tagIds.map((tagId) => ({
								scheduledTransactionId: id,
								tagId,
							})),
						)
						.run();
				}
				return toDtos(tx, [requireSchedule(tx, budgetId, id)])[0];
			},
			{ behavior: "immediate" },
		);
	}

	update(
		budgetId: string,
		scheduleId: string,
		input: UpdateScheduledInput,
		actorRole: BudgetRole = "editor",
	): ScheduledTransactionDto {
		requireWriteRole(actorRole);
		validateInput(input);
		const tagIds = validateTagIds(input.tagIds);
		return this.db.transaction(
			(tx) => {
				const current = toDtos(tx, [
					requireSchedule(tx, budgetId, scheduleId),
				])[0];
				const {
					accountId = current.accountId,
					transferAccountId = current.transferAccountId,
					frequency = current.frequency,
					intervalDays = current.intervalDays,
					nextDate = current.nextDate,
					endDate = current.endDate,
					autoPost = current.autoPost,
					status = current.status,
					amount = current.amount,
					payeeId = current.payeeId,
					categoryId = current.categoryId,
					memo = current.memo,
				} = input;
				const nextDateChanged =
					input.nextDate !== undefined && input.nextDate !== current.nextDate;
				const anchorDay = nextDateChanged
					? isValidDay(nextDate)
						? dayOfMonth(nextDate)
						: 0
					: current.anchorDay;
				const values: ScheduleValues = {
					accountId,
					transferAccountId,
					frequency,
					intervalDays,
					nextDate,
					endDate,
					anchorDay,
					autoPost,
					status,
					amount,
					payeeId,
					categoryId,
					memo,
				};
				validateValues(values);
				const writeValues = normalizeScheduleTransfer(tx, budgetId, values);
				if (tagIds !== undefined) requireTags(tx, budgetId, tagIds);
				tx.update(scheduledTransaction)
					.set(writeValues)
					.where(eq(scheduledTransaction.id, scheduleId))
					.run();
				if (tagIds !== undefined) {
					tx.delete(scheduledTransactionTag)
						.where(
							eq(scheduledTransactionTag.scheduledTransactionId, scheduleId),
						)
						.run();
					if (tagIds.length > 0) {
						tx.insert(scheduledTransactionTag)
							.values(
								tagIds.map((tagId) => ({
									scheduledTransactionId: scheduleId,
									tagId,
								})),
							)
							.run();
					}
				}
				return toDtos(tx, [requireSchedule(tx, budgetId, scheduleId)])[0];
			},
			{ behavior: "immediate" },
		);
	}

	delete(
		budgetId: string,
		scheduleId: string,
		actorRole: BudgetRole = "editor",
	): void {
		requireWriteRole(actorRole);
		this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				verifyReferences(tx, budgetId, schedule);
				tx.delete(scheduledTransaction)
					.where(eq(scheduledTransaction.id, scheduleId))
					.run();
			},
			{ behavior: "immediate" },
		);
	}

	postOccurrence(
		budgetId: string,
		scheduleId: string,
		actorRole: BudgetRole = "editor",
	): PostOccurrenceResult {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				requireActiveSchedule(schedule.status);
				if (schedule.closed) {
					throw new ServiceError(409, "Account is closed");
				}
				const { account, destination, categoryAccountId } = verifyReferences(
					tx,
					budgetId,
					schedule,
				);
				if (destination?.closed) {
					throw new ServiceError(409, "Destination account is closed");
				}
				if (destination && categoryAccountId !== undefined) {
					requireCrossBoundaryCategory(tx, budgetId, schedule.categoryId);
				}
				const attachedTags = tx
					.select({ tagId: scheduledTransactionTag.tagId })
					.from(scheduledTransactionTag)
					.where(eq(scheduledTransactionTag.scheduledTransactionId, scheduleId))
					.all();
				const transactionId = generateId();
				const counterpartId = destination ? generateId() : null;
				const occurrence = {
					date: schedule.nextDate,
					memo: schedule.memo,
					reconciled: false,
					reviewStatus: "reviewed",
					scheduledTransactionId: schedule.id,
					entryKind: "normal",
				} as const;
				const entries = [
					{
						...occurrence,
						id: transactionId,
						accountId: account.id,
						amount: schedule.amount,
						payeeId: destination ? null : schedule.payeeId,
						categoryId:
							categoryAccountId === account.id ? schedule.categoryId : null,
						cleared: account.type === "cash",
						transferTransactionId: counterpartId,
					},
				];
				if (destination && counterpartId) {
					entries.push({
						...occurrence,
						id: counterpartId,
						accountId: destination.id,
						amount: -schedule.amount,
						payeeId: null,
						categoryId:
							categoryAccountId === destination.id ? schedule.categoryId : null,
						cleared: destination.type === "cash",
						transferTransactionId: transactionId,
					});
				}
				// Enter Now writes directly to the ledger: no automatic Transaction Rules
				// or payee auto-category learning on either leg.
				tx.insert(transaction).values(entries).run();
				if (attachedTags.length > 0) {
					tx.insert(transactionTag)
						.values(
							entries.flatMap(({ id }) =>
								attachedTags.map(({ tagId }) => ({ transactionId: id, tagId })),
							),
						)
						.run();
				}
				return {
					transactionId,
					...advanceOccurrence(tx, toDto(schedule, [])),
				};
			},
			{ behavior: "immediate" },
		);
	}

	skipOccurrence(
		budgetId: string,
		scheduleId: string,
		actorRole: BudgetRole = "editor",
	): SkipOccurrenceResult {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				requireActiveSchedule(schedule.status);
				return advanceOccurrence(tx, toDto(schedule, []));
			},
			{ behavior: "immediate" },
		);
	}
}

const transferAccount = alias(financialAccount, "transfer_account");

function selectSchedules(db: Db, budgetId: string, scheduleId?: string) {
	return db
		.select({
			id: scheduledTransaction.id,
			accountId: scheduledTransaction.accountId,
			accountName: financialAccount.name,
			transferAccountId: scheduledTransaction.transferAccountId,
			transferAccountName: transferAccount.name,
			closed: financialAccount.closed,
			frequency: scheduledTransaction.frequency,
			intervalDays: scheduledTransaction.intervalDays,
			nextDate: scheduledTransaction.nextDate,
			endDate: scheduledTransaction.endDate,
			anchorDay: scheduledTransaction.anchorDay,
			autoPost: scheduledTransaction.autoPost,
			status: scheduledTransaction.status,
			amount: scheduledTransaction.amount,
			payeeId: scheduledTransaction.payeeId,
			payeeName: payee.name,
			categoryId: scheduledTransaction.categoryId,
			categoryName: category.name,
			memo: scheduledTransaction.memo,
		})
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(scheduledTransaction.accountId, financialAccount.id),
		)
		.leftJoin(
			transferAccount,
			and(
				eq(scheduledTransaction.transferAccountId, transferAccount.id),
				eq(transferAccount.budgetId, budgetId),
			),
		)
		.leftJoin(
			payee,
			and(
				eq(scheduledTransaction.payeeId, payee.id),
				eq(payee.budgetId, budgetId),
			),
		)
		.leftJoin(
			category,
			and(
				eq(scheduledTransaction.categoryId, category.id),
				exists(
					db
						.select({ id: categoryGroup.id })
						.from(categoryGroup)
						.where(
							and(
								eq(category.groupId, categoryGroup.id),
								eq(categoryGroup.budgetId, budgetId),
							),
						),
				),
			),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				scheduleId === undefined
					? undefined
					: eq(scheduledTransaction.id, scheduleId),
			),
		);
}

type ScheduleRow = ReturnType<
	ReturnType<typeof selectSchedules>["all"]
>[number];

function toDto(
	{ closed: _closed, ...row }: ScheduleRow,
	tags: TagReference[],
): ScheduledTransactionDto {
	return {
		...row,
		anchorDay: row.anchorDay ?? dayOfMonth(row.nextDate),
		tags,
	};
}

function toDtos(db: Db, rows: ScheduleRow[]): ScheduledTransactionDto[] {
	const tagsMap = loadTagsByOwnerId(
		db,
		"scheduledTransaction",
		rows.map((row) => row.id),
	);
	return rows.map((row) => toDto(row, tagsMap.get(row.id) ?? []));
}

function requireSchedule(
	db: Db,
	budgetId: string,
	scheduleId: string,
): ScheduleRow {
	const schedule = selectSchedules(db, budgetId, scheduleId).get();
	if (!schedule) throw new ServiceError(404, "Schedule not found");
	return schedule;
}

function requireActiveSchedule(status: ScheduleStatus): void {
	if (status === "paused") {
		throw new ServiceError(
			409,
			"Scheduled transaction is paused; resume it first",
		);
	}
	if (status === "ended") {
		throw new ServiceError(409, "Scheduled transaction has ended");
	}
}

function validateInput(input: unknown): void {
	if (!input || typeof input !== "object" || Array.isArray(input)) {
		throw new ServiceError(400, "Invalid schedule");
	}
}

function validateValues(values: ScheduleValues): void {
	const {
		accountId,
		transferAccountId,
		frequency,
		intervalDays,
		nextDate,
		endDate,
		autoPost,
		status,
		amount,
		payeeId,
		categoryId,
		memo,
	} = values;
	if (
		typeof accountId !== "string" ||
		(transferAccountId !== null &&
			(typeof transferAccountId !== "string" ||
				transferAccountId.length === 0)) ||
		!isValidScheduleFrequency(frequency) ||
		(intervalDays === null
			? frequency === "custom_days"
			: !Number.isSafeInteger(intervalDays) || intervalDays <= 0) ||
		!isValidDay(nextDate) ||
		(endDate !== null && (!isValidDay(endDate) || endDate < nextDate)) ||
		typeof autoPost !== "boolean" ||
		!isValidScheduleStatus(status) ||
		!isValidMinor(amount) ||
		(payeeId !== null && typeof payeeId !== "string") ||
		(categoryId !== null && typeof categoryId !== "string") ||
		(memo !== null && typeof memo !== "string")
	) {
		throw new ServiceError(400, "Invalid schedule");
	}
}

type ScheduleReferences = Pick<
	ScheduleValues,
	"accountId" | "transferAccountId" | "payeeId" | "categoryId"
>;
function normalizeScheduleTransfer(
	db: Db,
	budgetId: string,
	values: ScheduleValues,
): ScheduleValues {
	const { destination, categoryAccountId } = verifyReferences(
		db,
		budgetId,
		values,
	);
	if (!destination) return values;
	if (categoryAccountId !== undefined) {
		requireCrossBoundaryCategory(db, budgetId, values.categoryId);
	}
	return {
		...values,
		payeeId: null,
		categoryId: categoryAccountId === undefined ? null : values.categoryId,
	};
}

function verifyReferences(
	db: Db,
	budgetId: string,
	{ accountId, transferAccountId, payeeId, categoryId }: ScheduleReferences,
) {
	const account = requireAccount(db, budgetId, accountId);
	const destination =
		transferAccountId === null
			? null
			: requireAccount(db, budgetId, transferAccountId);
	const categoryAccountId = destination
		? transferCategoryAccountId(account, destination)
		: accountId;
	if (
		payeeId !== null &&
		!db
			.select({ id: payee.id })
			.from(payee)
			.where(and(eq(payee.id, payeeId), eq(payee.budgetId, budgetId)))
			.get()
	) {
		throw new ServiceError(404, "Payee not found");
	}
	requireCategories(db, budgetId, [categoryId]);
	return { account, destination, categoryAccountId };
}

function advanceOccurrence(
	db: Db,
	schedule: ScheduledTransactionDto,
): OccurrenceResult {
	const nextDate = advanceScheduledDate(
		schedule.nextDate,
		schedule.frequency,
		schedule.intervalDays,
		schedule.anchorDay,
	);
	if (
		nextDate === null ||
		(schedule.endDate !== null && nextDate > schedule.endDate)
	) {
		db.update(scheduledTransaction)
			.set({ status: "ended" })
			.where(eq(scheduledTransaction.id, schedule.id))
			.run();
		return { nextDate: null, completed: true };
	}
	db.update(scheduledTransaction)
		.set({ nextDate })
		.where(eq(scheduledTransaction.id, schedule.id))
		.run();
	return { nextDate, completed: false };
}
