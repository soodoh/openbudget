import { createHash } from "node:crypto";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function insertUser(db: BunSQLiteDatabase<typeof schema>, name: string) {
	const id = generateId();
	db.insert(schema.user)
		.values({
			id,
			name,
			email: `${id}@example.com`,
			emailVerified: false,
			createdAt: NOW,
			updatedAt: NOW,
		})
		.run();
	return id;
}

describe("PersonalAccessTokenService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let tokens: PersonalAccessTokenService;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		db = createTestDb();
		tokens = new PersonalAccessTokenService(db);
		userId = insertUser(db, "Token Owner");
		budgetId = new BudgetService(db).create(userId, { name: "Household" }).id;
	});

	it("returns the ob_pat_ secret once and stores only its SHA-256 digest and display prefix", () => {
		const { secret, token } = tokens.create(
			userId,
			{
				name: "Shortcuts",
				capability: "read_write",
				scopeMode: "all_budgets",
				expiry: "never",
			},
			NOW,
		);

		expect(secret).toMatch(/^ob_pat_[A-Za-z0-9_-]{40,}$/);
		expect(token).toMatchObject({
			name: "Shortcuts",
			tokenPrefix: secret.slice(0, 12),
			capability: "read_write",
			scopeMode: "all_budgets",
			budgets: [],
			expiresAt: null,
			lastUsedAt: null,
			createdAt: NOW.toISOString(),
		});
		expect(token).not.toHaveProperty("secret");

		const rows = db.select().from(schema.personalAccessToken).all();
		expect(rows).toHaveLength(1);
		expect(rows[0].tokenHash).toBe(
			createHash("sha256").update(secret).digest("hex"),
		);
		expect(rows[0].tokenPrefix).toBe(secret.slice(0, 12));
		expect(JSON.stringify(rows)).not.toContain(secret);

		// The secret can't be retrieved again.
		expect(JSON.stringify(tokens.list(userId, NOW))).not.toContain(secret);
	});

	it("authenticates a live token, records lastUsedAt, and rejects unknown, malformed, expired, and revoked secrets", () => {
		const { secret, token } = tokens.create(
			userId,
			{
				name: "Importer",
				capability: "read",
				scopeMode: "selected_budgets",
				budgetIds: [budgetId],
				expiry: "30d",
			},
			NOW,
		);
		expect(token.expiresAt).toBe(
			new Date(NOW.getTime() + 30 * DAY_MS).toISOString(),
		);
		expect(token.budgets).toEqual([{ id: budgetId, name: "Household" }]);

		const later = new Date(NOW.getTime() + DAY_MS);
		expect(tokens.authenticate(secret, later)).toEqual({
			tokenId: token.id,
			tokenName: "Importer",
			userId,
			capability: "read",
			scopeMode: "selected_budgets",
			budgetIds: [budgetId],
		});
		expect(tokens.list(userId, later)[0].lastUsedAt).toBe(later.toISOString());

		expect(tokens.authenticate(`${secret}x`, later)).toBeNull();
		expect(tokens.authenticate("not-a-token", later)).toBeNull();
		expect(tokens.authenticate("", later)).toBeNull();

		// Expired: the instant the expiry passes, the token stops working and leaves the list.
		const expiry = new Date(NOW.getTime() + 30 * DAY_MS);
		expect(tokens.authenticate(secret, expiry)).toBeNull();
		expect(tokens.list(userId, expiry)).toEqual([]);
		expect(tokens.list(userId, later)[0].lastUsedAt).toBe(later.toISOString());
	});

	it("revokes a token so its very next use fails, and only for its owner", () => {
		const { secret, token } = tokens.create(
			userId,
			{
				name: "Script",
				capability: "read_write",
				scopeMode: "all_budgets",
				expiry: "never",
			},
			NOW,
		);
		const otherUserId = insertUser(db, "Someone Else");

		expect(() => tokens.revoke(otherUserId, token.id, NOW)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(tokens.authenticate(secret, NOW)?.tokenId).toBe(token.id);

		tokens.revoke(userId, token.id, NOW);
		expect(tokens.authenticate(secret, NOW)).toBeNull();
		expect(tokens.list(userId, NOW)).toEqual([]);
		expect(() => tokens.revoke(userId, token.id, NOW)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});

	it("only scopes a token to Budgets its owner belongs to, and needs at least one", () => {
		const otherUserId = insertUser(db, "Someone Else");
		const foreignBudgetId = new BudgetService(db).create(otherUserId, {
			name: "Not Mine",
		}).id;
		const base = {
			name: "Scoped",
			capability: "read",
			scopeMode: "selected_budgets",
			expiry: "90d",
		} as const;

		expect(() =>
			tokens.create(
				userId,
				{ ...base, budgetIds: [budgetId, foreignBudgetId] },
				NOW,
			),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			tokens.create(userId, { ...base, budgetIds: [] }, NOW),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			tokens.create(
				userId,
				{ ...base, name: "  ", budgetIds: [budgetId] },
				NOW,
			),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(db.select().from(schema.personalAccessToken).all()).toEqual([]);

		// all_budgets ignores any budgetIds sent alongside it.
		const { token } = tokens.create(
			userId,
			{ ...base, scopeMode: "all_budgets", budgetIds: [foreignBudgetId] },
			NOW,
		);
		expect(token.budgets).toEqual([]);
		expect(token.expiresAt).toBe(
			new Date(NOW.getTime() + 90 * DAY_MS).toISOString(),
		);
	});
});
