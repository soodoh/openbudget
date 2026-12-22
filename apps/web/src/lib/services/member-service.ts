import { and, eq, inArray, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	budgetMember,
	financialAccount,
	transaction,
	transactionSplit,
	user,
} from "../../db/schema";
import type { BudgetRole } from "../contracts/common";
import type {
	AddMemberInput,
	BudgetMemberDto,
	TransferOwnershipInput,
} from "../contracts/planning";
import { generateId } from "../id";
import { ServiceError } from "./payee-service";
import { fallBackRulesNamingMember } from "./transaction-rule-warnings";

type Db = BunSQLiteDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const roles: BudgetRole[] = ["owner", "editor", "viewer"];

/** The Budget's account IDs, as a subquery for scoping Reviewer and attribution writes. */
function budgetAccountIds(tx: Tx, budgetId: string) {
	return tx
		.select({ id: financialAccount.id })
		.from(financialAccount)
		.where(eq(financialAccount.budgetId, budgetId));
}

/** Reverts every open (Needs Review) Reviewer assignment to `userId` to Anyone. */
function clearReviewerAssignments(tx: Tx, budgetId: string, userId: string) {
	tx.update(transaction)
		.set({ reviewerId: null })
		.where(
			and(
				eq(transaction.reviewerId, userId),
				// A Reviewed row keeps its reviewer as the record of who reviewed it.
				eq(transaction.reviewStatus, "needs_review"),
				inArray(transaction.accountId, budgetAccountIds(tx, budgetId)),
			),
		)
		.run();
}

/** Reverts the member's Member Attribution on accounts, transactions and splits to Shared. */
function clearAttribution(tx: Tx, budgetId: string, userId: string) {
	tx.update(financialAccount)
		.set({ attributedUserId: null })
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(financialAccount.attributedUserId, userId),
			),
		)
		.run();
	const accountIds = budgetAccountIds(tx, budgetId);
	tx.update(transaction)
		.set({ attributedUserId: null })
		.where(
			and(
				eq(transaction.attributedUserId, userId),
				inArray(transaction.accountId, accountIds),
			),
		)
		.run();
	tx.update(transactionSplit)
		.set({ attributedUserId: null })
		.where(
			and(
				eq(transactionSplit.attributedUserId, userId),
				inArray(
					transactionSplit.transactionId,
					tx
						.select({ id: transaction.id })
						.from(transaction)
						.where(inArray(transaction.accountId, accountIds)),
				),
			),
		)
		.run();
}

function memberName(tx: Tx, userId: string): string {
	return (
		tx.select({ name: user.name }).from(user).where(eq(user.id, userId)).get()
			?.name ?? userId
	);
}

function ownerCount(tx: Tx, budgetId: string): number {
	return tx
		.select()
		.from(budgetMember)
		.where(
			and(eq(budgetMember.budgetId, budgetId), eq(budgetMember.role, "owner")),
		)
		.all().length;
}

export class MemberService {
	constructor(private db: Db) {}

	list(budgetId: string): BudgetMemberDto[] {
		return this.db
			.select({
				id: budgetMember.id,
				budgetId: budgetMember.budgetId,
				userId: user.id,
				name: user.name,
				email: user.email,
				role: budgetMember.role,
				avatarMode: user.avatarMode,
				avatarEmoji: user.avatarEmoji,
				hasAvatarImage: sql<boolean>`${user.avatarImageKey} is not null`,
			})
			.from(budgetMember)
			.innerJoin(user, eq(budgetMember.userId, user.id))
			.where(eq(budgetMember.budgetId, budgetId))
			.all()
			.map((row) => ({
				...row,
				role: row.role as BudgetRole,
				hasAvatarImage: Boolean(row.hasAvatarImage),
			}));
	}

	addByEmail(budgetId: string, input: AddMemberInput): BudgetMemberDto {
		if (typeof input?.email !== "string" || !roles.includes(input.role))
			throw Response.json({ error: "Invalid member" }, { status: 400 });
		const email = input.email.trim().toLowerCase();
		if (!email)
			throw Response.json({ error: "Invalid email" }, { status: 400 });
		return this.db.transaction(
			(tx) => {
				const found = tx
					.select()
					.from(user)
					.where(sql`lower(${user.email}) = ${email}`)
					.get();
				if (!found)
					throw Response.json({ error: "User not found" }, { status: 404 });
				const existing = tx
					.select()
					.from(budgetMember)
					.where(
						and(
							eq(budgetMember.budgetId, budgetId),
							eq(budgetMember.userId, found.id),
						),
					)
					.get();
				if (existing)
					throw Response.json({ error: "Already a member" }, { status: 409 });
				const id = generateId();
				tx.insert(budgetMember)
					.values({ id, budgetId, userId: found.id, role: input.role })
					.run();
				return {
					id,
					budgetId,
					userId: found.id,
					name: found.name,
					email: found.email,
					role: input.role,
					avatarMode: found.avatarMode,
					avatarEmoji: found.avatarEmoji,
					hasAvatarImage: found.avatarImageKey !== null,
				};
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Demoting to Viewer keeps the member's Member Attribution but reverts their
	 * open Reviewer assignments to Anyone, because only an Owner or Editor can
	 * review (ADR-0007).
	 */
	updateRole(budgetId: string, memberId: string, role: BudgetRole): void {
		if (!roles.includes(role))
			throw Response.json({ error: "Invalid role" }, { status: 400 });
		this.db.transaction(
			(tx) => {
				const member = tx
					.select()
					.from(budgetMember)
					.where(
						and(
							eq(budgetMember.budgetId, budgetId),
							eq(budgetMember.id, memberId),
						),
					)
					.get();
				if (!member)
					throw Response.json({ error: "Member not found" }, { status: 404 });
				if (
					member.role === "owner" &&
					role !== "owner" &&
					ownerCount(tx, budgetId) <= 1
				)
					throw Response.json(
						{ error: "Cannot demote the last owner" },
						{ status: 409 },
					);
				tx.update(budgetMember)
					.set({ role })
					.where(eq(budgetMember.id, memberId))
					.run();
				if (role === "viewer" && member.role !== "viewer") {
					clearReviewerAssignments(tx, budgetId, member.userId);
					fallBackRulesNamingMember(
						tx,
						budgetId,
						{ userId: member.userId, name: memberName(tx, member.userId) },
						"demoted",
					);
				}
			},
			{ behavior: "immediate" },
		);
	}

	remove(budgetId: string, memberId: string): void {
		this.db.transaction(
			(tx) => {
				const member = tx
					.select()
					.from(budgetMember)
					.where(
						and(
							eq(budgetMember.budgetId, budgetId),
							eq(budgetMember.id, memberId),
						),
					)
					.get();
				if (!member)
					throw Response.json({ error: "Member not found" }, { status: 404 });
				if (member.role === "owner" && ownerCount(tx, budgetId) <= 1)
					throw Response.json(
						{ error: "Cannot remove the last owner" },
						{ status: 409 },
					);
				this.dropMember(tx, budgetId, member);
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Leave Budget: any member leaves cleanly, except the sole Owner, who must
	 * transfer ownership first.
	 */
	leave(budgetId: string, userId: string): void {
		this.db.transaction(
			(tx) => {
				const member = tx
					.select()
					.from(budgetMember)
					.where(
						and(
							eq(budgetMember.budgetId, budgetId),
							eq(budgetMember.userId, userId),
						),
					)
					.get();
				if (!member) throw new ServiceError(404, "Member not found");
				if (member.role === "owner" && ownerCount(tx, budgetId) <= 1)
					throw new ServiceError(
						409,
						"Transfer ownership to another member before leaving this Budget",
					);
				this.dropMember(tx, budgetId, member);
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Transfer Ownership: the acting Owner promotes another member to Owner and
	 * steps down to Editor (or stays a co-Owner with `keepCoOwner`) in one
	 * transaction, so the Budget always has an Owner.
	 */
	transferOwnership(
		budgetId: string,
		actorUserId: string,
		input: TransferOwnershipInput,
	): void {
		if (typeof input?.targetUserId !== "string" || !input.targetUserId)
			throw new ServiceError(400, "Choose a member to transfer ownership to");
		if (input.targetUserId === actorUserId)
			throw new ServiceError(400, "Choose a different member");
		this.db.transaction(
			(tx) => {
				const find = (userId: string) =>
					tx
						.select()
						.from(budgetMember)
						.where(
							and(
								eq(budgetMember.budgetId, budgetId),
								eq(budgetMember.userId, userId),
							),
						)
						.get();
				const actor = find(actorUserId);
				if (actor?.role !== "owner")
					throw new ServiceError(403, "Only an Owner can transfer ownership");
				const target = find(input.targetUserId);
				if (!target) throw new ServiceError(404, "Member not found");
				tx.update(budgetMember)
					.set({ role: "owner" })
					.where(eq(budgetMember.id, target.id))
					.run();
				if (!input.keepCoOwner) {
					tx.update(budgetMember)
						.set({ role: "editor" })
						.where(eq(budgetMember.id, actor.id))
						.run();
				}
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Deletes the membership and reverts what named the member: Reviewer
	 * assignments to Anyone, Member Attribution to Shared, and Transaction
	 * Rules (flagged with a warning). Recent Moves keeps its actor-name snapshot.
	 */
	private dropMember(
		tx: Tx,
		budgetId: string,
		member: { id: string; userId: string },
	) {
		tx.delete(budgetMember).where(eq(budgetMember.id, member.id)).run();
		clearReviewerAssignments(tx, budgetId, member.userId);
		clearAttribution(tx, budgetId, member.userId);
		fallBackRulesNamingMember(
			tx,
			budgetId,
			{ userId: member.userId, name: memberName(tx, member.userId) },
			"removed",
		);
	}
}
