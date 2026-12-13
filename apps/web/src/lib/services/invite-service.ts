import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import { budgetInvite, budgetMember } from "../../db/schema";
import {
	type BudgetRole,
	INVITE_LIFETIME_DAYS,
	INVITE_ROLES,
	type InviteRole,
} from "../contracts/common";
import { generateId } from "../id";
import { ServiceError } from "./payee-service";

type Db = BunSQLiteDatabase<typeof schema>;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BudgetInviteDto {
	id: string;
	budgetId: string;
	role: InviteRole;
	createdByUserId: string | null;
	createdAt: Date;
	expiresAt: Date;
}

/** The raw `token` is only ever returned here, by `create`. */
export interface CreatedInvite {
	invite: BudgetInviteDto;
	token: string;
}

function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

function requireOwner(actorRole: BudgetRole) {
	if (actorRole !== "owner")
		throw new ServiceError(403, "Only an Owner can manage invite links");
}

function toDto(row: typeof budgetInvite.$inferSelect): BudgetInviteDto {
	return {
		id: row.id,
		budgetId: row.budgetId,
		role: row.role,
		createdByUserId: row.createdByUserId,
		createdAt: row.createdAt,
		expiresAt: row.expiresAt,
	};
}

/**
 * Shareable Invite Links: zero-SMTP, single use, 14 days, revocable. The
 * Owner copies the link once; redeeming it (on login or registration) adds the
 * user to the Budget with the invited Budget Role.
 */
export class InviteService {
	constructor(private db: Db) {}

	create(
		budgetId: string,
		actorUserId: string,
		actorRole: BudgetRole,
		input: { role: InviteRole },
	): CreatedInvite {
		requireOwner(actorRole);
		if (!INVITE_ROLES.includes(input?.role))
			throw new ServiceError(400, "Invites grant the Editor or Viewer role");
		const token = randomBytes(32).toString("base64url");
		const createdAt = new Date();
		const row = {
			id: generateId(),
			budgetId,
			tokenHash: hashToken(token),
			role: input.role,
			createdByUserId: actorUserId,
			expiresAt: new Date(createdAt.getTime() + INVITE_LIFETIME_DAYS * DAY_MS),
			createdAt,
		};
		this.db.insert(budgetInvite).values(row).run();
		return {
			invite: toDto({
				...row,
				redeemedByUserId: null,
				redeemedAt: null,
				revokedAt: null,
			}),
			token,
		};
	}

	/** Invites that can still be redeemed, newest first. */
	listPending(budgetId: string, actorRole: BudgetRole): BudgetInviteDto[] {
		requireOwner(actorRole);
		return this.db
			.select()
			.from(budgetInvite)
			.where(
				and(
					eq(budgetInvite.budgetId, budgetId),
					isNull(budgetInvite.redeemedAt),
					isNull(budgetInvite.revokedAt),
					gt(budgetInvite.expiresAt, new Date()),
				),
			)
			.orderBy(desc(budgetInvite.createdAt))
			.all()
			.map(toDto);
	}

	revoke(budgetId: string, inviteId: string, actorRole: BudgetRole): void {
		requireOwner(actorRole);
		this.db.transaction(
			(tx) => {
				const row = tx
					.select()
					.from(budgetInvite)
					.where(
						and(
							eq(budgetInvite.budgetId, budgetId),
							eq(budgetInvite.id, inviteId),
						),
					)
					.get();
				if (!row) throw new ServiceError(404, "Invite not found");
				if (row.redeemedAt)
					throw new ServiceError(409, "Invite was already redeemed");
				if (row.revokedAt) return;
				tx.update(budgetInvite)
					.set({ revokedAt: new Date() })
					.where(eq(budgetInvite.id, inviteId))
					.run();
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Spends the invite and adds `userId` to its Budget in one transaction, so a
	 * link can never be used twice. An existing member keeps their role and the
	 * invite stays unspent.
	 */
	redeem(
		token: string,
		userId: string,
	): { budgetId: string; role: InviteRole } {
		return this.db.transaction(
			(tx) => {
				const row = tx
					.select()
					.from(budgetInvite)
					.where(eq(budgetInvite.tokenHash, hashToken(String(token))))
					.get();
				if (!row) throw new ServiceError(404, "Invite not found");
				const now = new Date();
				if (row.redeemedAt || row.revokedAt || row.expiresAt <= now)
					throw new ServiceError(
						410,
						"This invite link was already used, revoked, or has expired",
					);
				const existing = tx
					.select({ id: budgetMember.id })
					.from(budgetMember)
					.where(
						and(
							eq(budgetMember.budgetId, row.budgetId),
							eq(budgetMember.userId, userId),
						),
					)
					.get();
				if (existing)
					throw new ServiceError(
						409,
						"You are already a member of this Budget",
					);
				tx.update(budgetInvite)
					.set({ redeemedByUserId: userId, redeemedAt: now })
					.where(eq(budgetInvite.id, row.id))
					.run();
				tx.insert(budgetMember)
					.values({
						id: generateId(),
						budgetId: row.budgetId,
						userId,
						role: row.role,
					})
					.run();
				return { budgetId: row.budgetId, role: row.role };
			},
			{ behavior: "immediate" },
		);
	}
}
