import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { budgetMember } from "../db/schema";
import { auth } from "./auth";
import {
	type AuthenticatedPersonalAccessToken,
	PersonalAccessTokenService,
} from "./services/personal-access-token-service";

type Session = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

export type BudgetRole = "owner" | "editor" | "viewer";

const ROLE_HIERARCHY: Record<BudgetRole, number> = {
	viewer: 0,
	editor: 1,
	owner: 2,
};

export function hasMinRole(userRole: BudgetRole, minRole: BudgetRole): boolean {
	return ROLE_HIERARCHY[userRole] >= ROLE_HIERARCHY[minRole];
}

export async function getSession(
	request: Request,
): Promise<Session | undefined> {
	const session = await auth.api.getSession({
		headers: request.headers,
	});
	return session ?? undefined;
}

export async function requireSession(request: Request): Promise<Session> {
	const session = await getSession(request);
	if (!session) {
		throw Response.json({ error: "Unauthorized" }, { status: 401 });
	}
	return session;
}

/**
 * What follows `Bearer` in the request's Authorization header (possibly empty
 * or malformed), or `null` when the request doesn't use the Bearer scheme.
 */
function bearerAuthorization(request: Request): string | null {
	const match = /^Bearer(?:\s+(.*))?$/i.exec(
		request.headers.get("authorization")?.trim() ?? "",
	);
	return match ? (match[1] ?? "") : null;
}

/**
 * For routes that must stay session-only, such as managing **Personal Access
 * Tokens** (ADR-0008): refuses any request that presents a bearer token, even
 * alongside a valid session cookie.
 */
export async function requireInteractiveSession(
	request: Request,
): Promise<Session> {
	if (bearerAuthorization(request) !== null) {
		throw Response.json(
			{ error: "Personal Access Tokens cannot be used here; sign in instead" },
			{ status: 401 },
		);
	}
	return requireSession(request);
}

/**
 * Authenticates an `/api/v1` request by its `Authorization: Bearer ob_pat_…`
 * token. Session cookies are ignored. Throws `401` for a missing, malformed,
 * unknown, expired or revoked token, and records the token's use otherwise.
 */
export function requirePersonalAccessToken(
	request: Request,
): AuthenticatedPersonalAccessToken {
	const secret = bearerAuthorization(request);
	const token =
		secret && !/\s/.test(secret)
			? new PersonalAccessTokenService(db).authenticate(secret)
			: null;
	if (!token) {
		throw Response.json(
			{ error: "Unauthorized" },
			{ status: 401, headers: { "WWW-Authenticate": "Bearer" } },
		);
	}
	return token;
}

export async function requireBudgetAccess(
	request: Request,
	budgetId: string,
	minRole: BudgetRole = "viewer",
): Promise<Session & { budgetRole: BudgetRole }> {
	const session = await requireSession(request);

	const member = db
		.select({ role: budgetMember.role })
		.from(budgetMember)
		.where(
			and(
				eq(budgetMember.budgetId, budgetId),
				eq(budgetMember.userId, session.user.id),
			),
		)
		.get();

	if (!member || !hasMinRole(member.role as BudgetRole, minRole)) {
		throw Response.json({ error: "Forbidden" }, { status: 403 });
	}

	return { ...session, budgetRole: member.role as BudgetRole };
}
