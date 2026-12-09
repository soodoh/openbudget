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

/** The bearer credential a request carries, if it uses the Bearer scheme. */
function bearerCredential(request: Request): string | undefined {
	const match = /^Bearer\s+(\S+)\s*$/i.exec(
		request.headers.get("authorization") ?? "",
	);
	return match?.[1];
}

/**
 * For routes that must stay session-only, such as managing **Personal Access
 * Tokens** (ADR-0008): refuses any request that presents a bearer token, even
 * alongside a valid session cookie.
 */
export async function requireInteractiveSession(
	request: Request,
): Promise<Session> {
	if (/^Bearer\b/i.test(request.headers.get("authorization") ?? "")) {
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
	const secret = bearerCredential(request);
	const token =
		secret === undefined
			? null
			: new PersonalAccessTokenService(db).authenticate(secret);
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
