import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
	budget,
	budgetMember,
	personalAccessToken,
	personalAccessTokenBudget,
} from "@/db/schema";
import {
	type BudgetRole,
	PERSONAL_ACCESS_TOKEN_EXPIRY_DAYS,
	type PersonalAccessTokenCapability,
	type PersonalAccessTokenScopeMode,
} from "@/lib/contracts/common";
import {
	type CreatedPersonalAccessToken,
	createPersonalAccessTokenInput,
	PERSONAL_ACCESS_TOKEN_SECRET_PREFIX,
	type PersonalAccessTokenSummary,
} from "@/lib/contracts/personal-access-tokens";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	ServiceError,
} from "./payee-service";

/** Characters of the secret kept for display (`ob_pat_` plus five). */
const DISPLAY_PREFIX_LENGTH = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

function hashSecret(secret: string): string {
	return createHash("sha256").update(secret).digest("hex");
}

type TokenRow = typeof personalAccessToken.$inferSelect;

/**
 * The token behind an authenticated `/api/v1` request. Budget endpoints cap
 * `capability` and `budgetIds` by the owner's live **Budget Role** (ADR-0008);
 * `tokenId`/`tokenName` attribute API mutations to the token.
 */
export interface AuthenticatedPersonalAccessToken {
	tokenId: string;
	tokenName: string;
	userId: string;
	capability: PersonalAccessTokenCapability;
	scopeMode: PersonalAccessTokenScopeMode;
	/** The selected **Budgets** (empty for `all_budgets`). */
	budgetIds: string[];
}

/** A Budget a token can reach, with its owner's live **Budget Role** there. */
export interface ReachableBudget {
	budgetId: string;
	role: BudgetRole;
}

/** A Budget a token can reach, with the owner's live **Budget Role** in it. */
export type ReachableBudgetDetails = Pick<
	typeof budget.$inferSelect,
	"id" | "name" | "mode" | "currency" | "timezone" | "createdAt" | "updatedAt"
> & { role: BudgetRole };

/**
 * Creates, lists and revokes a user's **Personal Access Tokens**. Callers must
 * reach these only from a signed-in session, never from a bearer token.
 */
export class PersonalAccessTokenService {
	private db: LedgerDb;
	constructor(db: LedgerDb) {
		this.db = db;
	}

	create(
		userId: string,
		/** Validated here, so routes can pass the parsed request body. */
		rawInput: unknown,
		now = new Date(),
	): CreatedPersonalAccessToken {
		const input = ledgerInput(createPersonalAccessTokenInput, rawInput);
		const budgetIds =
			input.scopeMode === "selected_budgets"
				? [...new Set(input.budgetIds)]
				: [];
		const secret = `${PERSONAL_ACCESS_TOKEN_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
		const days = PERSONAL_ACCESS_TOKEN_EXPIRY_DAYS[input.expiry];
		const id = generateId();

		this.db.transaction((tx) => {
			requireMemberBudgets(tx, userId, budgetIds);
			tx.insert(personalAccessToken)
				.values({
					id,
					userId,
					name: input.name,
					tokenPrefix: secret.slice(0, DISPLAY_PREFIX_LENGTH),
					tokenHash: hashSecret(secret),
					capability: input.capability,
					scopeMode: input.scopeMode,
					expiresAt:
						days === null ? null : new Date(now.getTime() + days * DAY_MS),
					createdAt: now,
				})
				.run();
			if (budgetIds.length) {
				tx.insert(personalAccessTokenBudget)
					.values(budgetIds.map((budgetId) => ({ tokenId: id, budgetId })))
					.run();
			}
		});

		const [token] = this.summarize(
			this.db
				.select()
				.from(personalAccessToken)
				.where(eq(personalAccessToken.id, id))
				.all(),
		);
		return { token, secret };
	}

	/** The user's active tokens (neither revoked nor expired), newest first. */
	list(userId: string, now = new Date()): PersonalAccessTokenSummary[] {
		const rows = this.db
			.select()
			.from(personalAccessToken)
			.where(eq(personalAccessToken.userId, userId))
			.orderBy(desc(personalAccessToken.createdAt))
			.all()
			.filter((row) => isActive(row, now));
		return this.summarize(rows);
	}

	/** Revokes one of the user's active tokens; its very next use fails. */
	revoke(userId: string, tokenId: string, now = new Date()): void {
		const row = this.db
			.select()
			.from(personalAccessToken)
			.where(
				and(
					eq(personalAccessToken.id, tokenId),
					eq(personalAccessToken.userId, userId),
				),
			)
			.get();
		if (!row || row.revokedAt !== null) {
			throw new ServiceError(404, "Personal Access Token not found");
		}
		this.db
			.update(personalAccessToken)
			.set({ revokedAt: now })
			.where(eq(personalAccessToken.id, tokenId))
			.run();
	}

	/**
	 * Resolves a raw bearer secret to its live token and records the use.
	 * Unknown, malformed, expired and revoked secrets all return `null`.
	 */
	authenticate(
		secret: string,
		now = new Date(),
	): AuthenticatedPersonalAccessToken | null {
		if (!secret.startsWith(PERSONAL_ACCESS_TOKEN_SECRET_PREFIX)) return null;
		const row = this.db
			.select()
			.from(personalAccessToken)
			.where(eq(personalAccessToken.tokenHash, hashSecret(secret)))
			.get();
		if (!row || !isActive(row, now)) return null;
		this.db
			.update(personalAccessToken)
			.set({ lastUsedAt: now })
			.where(eq(personalAccessToken.id, row.id))
			.run();
		return {
			tokenId: row.id,
			tokenName: row.name,
			userId: row.userId,
			capability: row.capability,
			scopeMode: row.scopeMode,
			budgetIds: this.db
				.select({ budgetId: personalAccessTokenBudget.budgetId })
				.from(personalAccessTokenBudget)
				.where(eq(personalAccessTokenBudget.tokenId, row.id))
				.all()
				.map(({ budgetId }) => budgetId),
		};
	}

	/**
	 * Every Budget the token can reach right now: its scope intersected with
	 * the owner's current memberships, each with the owner's live **Budget
	 * Role**. Read on every request, so removing or demoting a member takes
	 * effect immediately (ADR-0008).
	 */
	reachableBudgets(token: AuthenticatedPersonalAccessToken): ReachableBudget[] {
		const memberships = this.db
			.select({ budgetId: budgetMember.budgetId, role: budgetMember.role })
			.from(budgetMember)
			.where(eq(budgetMember.userId, token.userId))
			.all()
			.map(({ budgetId, role }) => ({ budgetId, role: role as BudgetRole }));
		if (token.scopeMode === "all_budgets") return memberships;
		const scoped = new Set(token.budgetIds);
		return memberships.filter(({ budgetId }) => scoped.has(budgetId));
	}

	/**
	 * The Budgets behind `reachableBudgets`, each with the owner's live role,
	 * ordered by name.
	 */
	listReachableBudgets(
		token: AuthenticatedPersonalAccessToken,
	): ReachableBudgetDetails[] {
		const reachable = this.reachableBudgets(token);
		if (!reachable.length) return [];
		const roles = new Map(
			reachable.map(({ budgetId, role }) => [budgetId, role]),
		);
		return this.db
			.select({
				id: budget.id,
				name: budget.name,
				mode: budget.mode,
				currency: budget.currency,
				timezone: budget.timezone,
				createdAt: budget.createdAt,
				updatedAt: budget.updatedAt,
			})
			.from(budget)
			.where(inArray(budget.id, [...roles.keys()]))
			.all()
			.flatMap((row) => {
				const role = roles.get(row.id);
				return role ? [{ ...row, role }] : [];
			})
			.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
	}

	private summarize(rows: TokenRow[]): PersonalAccessTokenSummary[] {
		const ids = rows.map(({ id }) => id);
		const scoped = ids.length
			? this.db
					.select({
						tokenId: personalAccessTokenBudget.tokenId,
						id: budget.id,
						name: budget.name,
					})
					.from(personalAccessTokenBudget)
					.innerJoin(budget, eq(budget.id, personalAccessTokenBudget.budgetId))
					.where(inArray(personalAccessTokenBudget.tokenId, ids))
					.orderBy(budget.name)
					.all()
			: [];
		return rows.map((row) => ({
			id: row.id,
			name: row.name,
			tokenPrefix: row.tokenPrefix,
			capability: row.capability,
			scopeMode: row.scopeMode,
			budgets: scoped
				.filter(({ tokenId }) => tokenId === row.id)
				.map(({ id, name }) => ({ id, name })),
			expiresAt: row.expiresAt?.toISOString() ?? null,
			lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
			createdAt: row.createdAt.toISOString(),
		}));
	}
}

function isActive(
	row: Pick<TokenRow, "revokedAt" | "expiresAt">,
	now: Date,
): boolean {
	return (
		row.revokedAt === null &&
		(row.expiresAt === null || row.expiresAt.getTime() > now.getTime())
	);
}

/** A token may only be scoped to **Budgets** its owner belongs to. */
function requireMemberBudgets(
	db: DbExecutor,
	userId: string,
	budgetIds: string[],
): void {
	if (!budgetIds.length) return;
	const memberOf = db
		.select({ budgetId: budgetMember.budgetId })
		.from(budgetMember)
		.where(
			and(
				eq(budgetMember.userId, userId),
				inArray(budgetMember.budgetId, budgetIds),
			),
		)
		.all();
	if (memberOf.length !== budgetIds.length) {
		throw new ServiceError(403, "You can only scope a token to your Budgets");
	}
}
