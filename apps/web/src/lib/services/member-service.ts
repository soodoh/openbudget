import { and, eq, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import { budgetMember, user } from "../../db/schema";
import type { BudgetRole } from "../contracts/common";
import type { AddMemberInput, BudgetMemberDto } from "../contracts/planning";
import { generateId } from "../id";
import { flagRulesNamingRemovedMember } from "./transaction-rule-warnings";

type Db = BunSQLiteDatabase<typeof schema>;
const roles: BudgetRole[] = ["owner", "editor", "viewer"];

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
			})
			.from(budgetMember)
			.innerJoin(user, eq(budgetMember.userId, user.id))
			.where(eq(budgetMember.budgetId, budgetId))
			.all()
			.map((row) => ({ ...row, role: row.role as BudgetRole }));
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
				};
			},
			{ behavior: "immediate" },
		);
	}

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
					tx
						.select()
						.from(budgetMember)
						.where(
							and(
								eq(budgetMember.budgetId, budgetId),
								eq(budgetMember.role, "owner"),
							),
						)
						.all().length <= 1
				)
					throw Response.json(
						{ error: "Cannot demote the last owner" },
						{ status: 409 },
					);
				tx.update(budgetMember)
					.set({ role })
					.where(eq(budgetMember.id, memberId))
					.run();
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
				if (
					member.role === "owner" &&
					tx
						.select()
						.from(budgetMember)
						.where(
							and(
								eq(budgetMember.budgetId, budgetId),
								eq(budgetMember.role, "owner"),
							),
						)
						.all().length <= 1
				)
					throw Response.json(
						{ error: "Cannot remove the last owner" },
						{ status: 409 },
					);
				tx.delete(budgetMember).where(eq(budgetMember.id, memberId)).run();
				const removed = tx
					.select({ name: user.name })
					.from(user)
					.where(eq(user.id, member.userId))
					.get();
				flagRulesNamingRemovedMember(tx, budgetId, {
					userId: member.userId,
					name: removed?.name ?? member.userId,
				});
			},
			{ behavior: "immediate" },
		);
	}
}
