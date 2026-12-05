import { and, asc, eq, exists, inArray, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	category,
	categoryGroup,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionTag,
	tag,
	transaction,
	transactionTag,
} from "../../db/schema";
import {
	type BudgetRole,
	type Day,
	isValidDay,
	isValidMinor,
	type ScheduleFrequency,
} from "../contracts/common";
import type { TagReference } from "../contracts/ledger";
import type {
	CreateScheduledInput,
	ScheduledTransactionDto,
	UpdateScheduledInput,
} from "../contracts/planning";
import { generateId } from "../id";
import { advanceScheduledDate } from "../planning/occurrences";
import { toTagReference } from "./tag-service";

type Db = BunSQLiteDatabase<typeof schema>;
type ScheduleValues = Required<Omit<CreateScheduledInput, "tagIds">>;
type OccurrenceResult = { nextDate: Day | null; completed: boolean };
export type PostOccurrenceResult = OccurrenceResult & { transactionId: string };
export type SkipOccurrenceResult = OccurrenceResult;

const frequencies: ScheduleFrequency[] = [
	"once",
	"daily",
	"weekly",
	"biweekly",
	"monthly",
	"yearly",
	"custom_days",
];

function requireScheduleWriteRole(actorRole: BudgetRole): void {
	if (actorRole === "viewer") {
		throw Response.json({ error: "Forbidden" }, { status: 403 });
	}
}

function validateTagIds(tagIds: unknown): string[] | undefined {
	if (tagIds === undefined) return undefined;
	if (
		!Array.isArray(tagIds) ||
		tagIds.some((item) => typeof item !== "string" || item.length === 0)
	) {
		throw Response.json({ error: "Invalid schedule" }, { status: 400 });
	}
	return [...new Set(tagIds)];
}

function verifyTags(db: Db, budgetId: string, tagIds: string[]): void {
	if (tagIds.length === 0) return;
	const found = db
		.select({ id: tag.id })
		.from(tag)
		.where(and(eq(tag.budgetId, budgetId), inArray(tag.id, tagIds)))
		.all();
	if (found.length !== tagIds.length) {
		throw Response.json({ error: "Tag not found" }, { status: 404 });
	}
}

function scheduleTagsById(
	db: Db,
	scheduleIds: string[],
): Map<string, TagReference[]> {
	const map = new Map<string, TagReference[]>();
	if (scheduleIds.length === 0) return map;
	const rows = db
		.select({
			scheduledTransactionId: scheduledTransactionTag.scheduledTransactionId,
			id: tag.id,
			name: tag.name,
			color: tag.color,
			isArchived: tag.isArchived,
		})
		.from(scheduledTransactionTag)
		.innerJoin(tag, eq(tag.id, scheduledTransactionTag.tagId))
		.where(inArray(scheduledTransactionTag.scheduledTransactionId, scheduleIds))
		.orderBy(asc(tag.sortOrder), asc(sql`lower(${tag.name})`), asc(tag.id))
		.all();
	for (const row of rows) {
		const ref = toTagReference(row);
		const existing = map.get(row.scheduledTransactionId);
		if (existing) existing.push(ref);
		else map.set(row.scheduledTransactionId, [ref]);
	}
	return map;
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
		requireScheduleWriteRole(actorRole);
		validateInput(input);
		const tagIds = validateTagIds(input.tagIds);
		const {
			accountId,
			frequency,
			intervalDays = null,
			nextDate,
			endDate = null,
			amount,
			payeeId = null,
			categoryId = null,
			memo = null,
		} = input;
		const values = {
			accountId,
			frequency,
			intervalDays,
			nextDate,
			endDate,
			amount,
			payeeId,
			categoryId,
			memo,
		};
		validateValues(values);
		return this.db.transaction(
			(tx) => {
				verifyReferences(tx, budgetId, values);
				if (tagIds) verifyTags(tx, budgetId, tagIds);
				const id = generateId();
				tx.insert(scheduledTransaction)
					.values({ id, ...values })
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
		requireScheduleWriteRole(actorRole);
		validateInput(input);
		const tagIds = validateTagIds(input.tagIds);
		return this.db.transaction(
			(tx) => {
				const current = toDtos(tx, [
					requireSchedule(tx, budgetId, scheduleId),
				])[0];
				const {
					accountId = current.accountId,
					frequency = current.frequency,
					intervalDays = current.intervalDays,
					nextDate = current.nextDate,
					endDate = current.endDate,
					amount = current.amount,
					payeeId = current.payeeId,
					categoryId = current.categoryId,
					memo = current.memo,
				} = input;
				const values = {
					accountId,
					frequency,
					intervalDays,
					nextDate,
					endDate,
					amount,
					payeeId,
					categoryId,
					memo,
				};
				validateValues(values);
				verifyReferences(tx, budgetId, values);
				if (tagIds !== undefined) verifyTags(tx, budgetId, tagIds);
				tx.update(scheduledTransaction)
					.set(values)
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
		requireScheduleWriteRole(actorRole);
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
		requireScheduleWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				if (schedule.closed)
					throw Response.json({ error: "Account is closed" }, { status: 409 });
				verifyReferences(tx, budgetId, schedule);
				const attachedTags = tx
					.select({ tagId: scheduledTransactionTag.tagId })
					.from(scheduledTransactionTag)
					.where(eq(scheduledTransactionTag.scheduledTransactionId, scheduleId))
					.all();
				const transactionId = generateId();
				tx.insert(transaction)
					.values({
						id: transactionId,
						accountId: schedule.accountId,
						date: schedule.nextDate,
						amount: schedule.amount,
						payeeId: schedule.payeeId,
						categoryId: schedule.categoryId,
						memo: schedule.memo,
						cleared: false,
						reconciled: false,
						reviewStatus: "reviewed",
						entryKind: "normal",
					})
					.run();
				if (attachedTags.length > 0) {
					tx.insert(transactionTag)
						.values(
							attachedTags.map(({ tagId }) => ({
								transactionId,
								tagId,
							})),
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
		requireScheduleWriteRole(actorRole);
		return this.db.transaction(
			(tx) =>
				advanceOccurrence(
					tx,
					toDto(requireSchedule(tx, budgetId, scheduleId), []),
				),
			{ behavior: "immediate" },
		);
	}
}

function selectSchedules(db: Db, budgetId: string, scheduleId?: string) {
	return db
		.select({
			id: scheduledTransaction.id,
			accountId: scheduledTransaction.accountId,
			accountName: financialAccount.name,
			closed: financialAccount.closed,
			frequency: scheduledTransaction.frequency,
			intervalDays: scheduledTransaction.intervalDays,
			nextDate: scheduledTransaction.nextDate,
			endDate: scheduledTransaction.endDate,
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
	return { ...row, frequency: row.frequency as ScheduleFrequency, tags };
}

function toDtos(db: Db, rows: ScheduleRow[]): ScheduledTransactionDto[] {
	const tagsMap = scheduleTagsById(
		db,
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
	if (!schedule)
		throw Response.json({ error: "Schedule not found" }, { status: 404 });
	return schedule;
}

function validateInput(input: unknown): void {
	if (!input || typeof input !== "object" || Array.isArray(input))
		throw Response.json({ error: "Invalid schedule" }, { status: 400 });
}

function validateValues(values: ScheduleValues): void {
	const {
		accountId,
		frequency,
		intervalDays,
		nextDate,
		endDate,
		amount,
		payeeId,
		categoryId,
		memo,
	} = values;
	if (
		typeof accountId !== "string" ||
		!frequencies.includes(frequency) ||
		(intervalDays === null
			? frequency === "custom_days"
			: !Number.isSafeInteger(intervalDays) || intervalDays <= 0) ||
		!isValidDay(nextDate) ||
		(endDate !== null && (!isValidDay(endDate) || endDate < nextDate)) ||
		!isValidMinor(amount) ||
		(payeeId !== null && typeof payeeId !== "string") ||
		(categoryId !== null && typeof categoryId !== "string") ||
		(memo !== null && typeof memo !== "string")
	) {
		throw Response.json({ error: "Invalid schedule" }, { status: 400 });
	}
}

type ScheduleReferences = Pick<
	ScheduleValues,
	"accountId" | "payeeId" | "categoryId"
>;
function verifyReferences(
	db: Db,
	budgetId: string,
	{ accountId, payeeId, categoryId }: ScheduleReferences,
): void {
	const account = db
		.select({ id: financialAccount.id })
		.from(financialAccount)
		.where(
			and(
				eq(financialAccount.id, accountId),
				eq(financialAccount.budgetId, budgetId),
			),
		)
		.get();
	if (!account)
		throw Response.json({ error: "Account not found" }, { status: 404 });
	if (
		payeeId !== null &&
		!db
			.select({ id: payee.id })
			.from(payee)
			.where(and(eq(payee.id, payeeId), eq(payee.budgetId, budgetId)))
			.get()
	) {
		throw Response.json({ error: "Payee not found" }, { status: 404 });
	}
	if (
		categoryId !== null &&
		!db
			.select({ id: category.id })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(
				and(eq(category.id, categoryId), eq(categoryGroup.budgetId, budgetId)),
			)
			.get()
	) {
		throw Response.json({ error: "Category not found" }, { status: 404 });
	}
}

function advanceOccurrence(
	db: Db,
	schedule: ScheduledTransactionDto,
): OccurrenceResult {
	const nextDate = advanceScheduledDate(
		schedule.nextDate,
		schedule.frequency,
		schedule.intervalDays,
	);
	if (
		nextDate === null ||
		(schedule.endDate !== null && nextDate > schedule.endDate)
	) {
		db.delete(scheduledTransaction)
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
