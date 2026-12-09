import { z } from "zod";
import {
	PERSONAL_ACCESS_TOKEN_CAPABILITIES,
	PERSONAL_ACCESS_TOKEN_EXPIRIES,
	PERSONAL_ACCESS_TOKEN_SCOPE_MODES,
	type PersonalAccessTokenCapability,
	type PersonalAccessTokenScopeMode,
} from "./common";

/** Every raw **Personal Access Token** secret starts with this. */
export const PERSONAL_ACCESS_TOKEN_SECRET_PREFIX = "ob_pat_";

export const PERSONAL_ACCESS_TOKEN_NAME_MAX_LENGTH = 100;

export const createPersonalAccessTokenInput = z
	.object({
		name: z.string().trim().min(1).max(PERSONAL_ACCESS_TOKEN_NAME_MAX_LENGTH),
		capability: z.enum(PERSONAL_ACCESS_TOKEN_CAPABILITIES),
		scopeMode: z.enum(PERSONAL_ACCESS_TOKEN_SCOPE_MODES),
		budgetIds: z.array(z.string().min(1)).default([]),
		expiry: z.enum(PERSONAL_ACCESS_TOKEN_EXPIRIES),
	})
	.refine(
		(input) => input.scopeMode === "all_budgets" || input.budgetIds.length > 0,
		{ path: ["budgetIds"], message: "Select at least one Budget" },
	);

export type CreatePersonalAccessTokenInput = z.input<
	typeof createPersonalAccessTokenInput
>;

/** A token as listed in Account Settings. Never carries the secret. */
export interface PersonalAccessTokenSummary {
	id: string;
	name: string;
	/** The secret's first characters, for recognizing a token (`ob_pat_xxxxx`). */
	tokenPrefix: string;
	capability: PersonalAccessTokenCapability;
	scopeMode: PersonalAccessTokenScopeMode;
	/** The selected **Budgets** (empty for `all_budgets`). */
	budgets: { id: string; name: string }[];
	/** ISO timestamps. */
	expiresAt: string | null;
	lastUsedAt: string | null;
	createdAt: string;
}

/** The create response: the only time the raw secret leaves the server. */
export interface CreatedPersonalAccessToken {
	token: PersonalAccessTokenSummary;
	secret: string;
}
