import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import { MAX_MIGRATION_IMPORT_BYTES } from "@/lib/contracts/migration";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { ExportService } from "@/lib/services/export-service";
import { createTestDb } from "../test-utils";

type Handler = (context: { request: Request }) => Promise<Response>;

describe("/api/budgets/import routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let restorerId: string;
	let activeUserId: string | null;
	let backup: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ownerId = generateId();
		restorerId = generateId();
		const now = new Date();
		db.insert(schema.user)
			.values(
				[ownerId, restorerId].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
					emailVerified: false,
					createdAt: now,
					updatedAt: now,
				})),
			)
			.run();
		activeUserId = restorerId;
		const source = new BudgetService(db).create(ownerId, {
			name: "Source",
			template: "blank",
		});
		new AccountService(db).create(source.id, {
			name: "Checking",
			type: "checking",
			openingBalance: 12_345,
			openingDate: "2026-01-01",
		});
		backup = JSON.stringify(
			new ExportService(db).exportBackup(source.id, ownerId),
		);
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	async function loadHandlers() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () =>
						activeUserId ? { user: { id: activeUserId } } : null,
					),
				},
			},
		}));
		const handler = async (path: string): Promise<Handler> => {
			const route = await import(path);
			const post = route.Route.options.server?.handlers?.POST;
			if (typeof post !== "function") throw new Error(`No POST in ${path}`);
			return post as Handler;
		};
		return {
			preview: await handler("@/routes/api/budgets/import.preview"),
			commit: await handler("@/routes/api/budgets/import"),
		};
	}

	function post(body: unknown, headers: Record<string, string> = {}) {
		return {
			request: new Request("http://localhost/api/budgets/import", {
				method: "POST",
				headers: { "Content-Type": "application/json", ...headers },
				body: JSON.stringify(body),
			}),
		};
	}

	function budgetCount() {
		return db.select().from(schema.budget).all().length;
	}

	it("previews without writing, then commits a Budget owned by the signed-in user", async () => {
		const { preview, commit } = await loadHandlers();
		const before = budgetCount();

		const previewed = await preview(
			post({ source: "openbudget_json", contents: backup }),
		);
		expect(previewed.status).toBe(200);
		expect(await previewed.json()).toMatchObject({
			canCommit: true,
			budget: { name: "Source", mode: "zero_based" },
			accounts: [{ name: "Checking", balance: 12_345, matches: true }],
		});
		expect(budgetCount()).toBe(before);

		const committed = await commit(
			post({ source: "openbudget_json", contents: backup, name: " Restored " }),
		);
		expect(committed.status).toBe(201);
		const created = (await committed.json()) as { id: string; name: string };
		expect(created.name).toBe("Restored");
		expect(
			db
				.select({
					userId: schema.budgetMember.userId,
					role: schema.budgetMember.role,
				})
				.from(schema.budgetMember)
				.where(eq(schema.budgetMember.budgetId, created.id))
				.all(),
		).toEqual([{ userId: restorerId, role: "owner" }]);
	});

	it("refuses to commit a backup from a newer OpenBudget with 422", async () => {
		const { preview, commit } = await loadHandlers();
		const newer = JSON.stringify({
			...JSON.parse(backup),
			formatVersion: BACKUP_FORMAT_VERSION + 1,
		});
		const before = budgetCount();

		const previewed = await preview(
			post({ source: "openbudget_json", contents: newer }),
		);
		expect(await previewed.json()).toMatchObject({
			canCommit: false,
			errors: [expect.stringContaining("newer version of OpenBudget")],
		});
		const committed = await commit(
			post({ source: "openbudget_json", contents: newer, name: "New" }),
		);
		expect(committed.status).toBe(422);
		expect(await committed.json()).toEqual({
			error:
				"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.",
		});
		expect(budgetCount()).toBe(before);
	});

	it("rejects bad requests, oversized uploads and signed-out users", async () => {
		const { preview, commit } = await loadHandlers();

		expect(
			(await commit(post({ source: "openbudget_json", contents: backup })))
				.status,
		).toBe(400);
		expect(
			(await preview(post({ source: "quicken", contents: backup }))).status,
		).toBe(400);
		expect(
			(
				await preview(
					post(
						{ source: "openbudget_json", contents: backup },
						{ "Content-Length": String(MAX_MIGRATION_IMPORT_BYTES + 1) },
					),
				)
			).status,
		).toBe(413);

		activeUserId = null;
		const signedOut = await preview(
			post({ source: "openbudget_json", contents: backup }),
		).catch((error: unknown) => error);
		expect(signedOut).toBeInstanceOf(Response);
		expect((signedOut as Response).status).toBe(401);
	});

	it("previews and commits a multi-file Monarch CSV bundle into a Forecast Mode Budget and rejects malformed bundles", async () => {
		const { preview, commit } = await loadHandlers();
		const before = budgetCount();

		const fileA = [
			"Date,Merchant,Category,Account,Amount,Tags,Owner,Id",
			"2026-02-27,Chase Payment,Credit Card Payment,Checking,-250.00,,,m-out",
			'2026-02-28,Blue Bottle,Coffee,Checking,-5.50,"Work, Reimbursable",Alex,m-1',
		].join("\n");
		const fileB = [
			"Date,Merchant,Category,Account,Amount,Tags,Owner,Id",
			'2026-02-28,Blue Bottle,Coffee,Checking,-5.50,"Work, Reimbursable",Alex,m-1',
			"2026-03-01,Payment Thank You,Credit Card Payment,Sapphire,250.00,,,m-in",
		].join("\n");
		const bundle = {
			transactionsFiles: [
				{ fileName: "jan-feb.csv", contents: fileA },
				{ fileName: "feb-mar.csv", contents: fileB },
			],
			balanceHistoryFile: null,
			budgetFile: null,
			overrides: {},
		};

		const previewed = await preview(post({ source: "monarch", bundle }));
		expect(previewed.status).toBe(200);
		expect(await previewed.json()).toMatchObject({
			source: "monarch",
			canCommit: true,
			budget: { mode: "forecast" },
			counts: { accounts: 2, tags: 2, transactions: 3, transfers: 1 },
			memberAttribution: [
				expect.objectContaining({ sourceOwner: "Alex", rowCount: 1 }),
				expect.objectContaining({ sourceOwner: null, rowCount: 2 }),
			],
		});
		expect(budgetCount()).toBe(before);

		const committed = await commit(
			post({ source: "monarch", bundle, name: " Monarch Household " }),
		);
		expect(committed.status).toBe(201);
		expect(await committed.json()).toMatchObject({
			name: "Monarch Household",
			mode: "forecast",
		});
		expect(budgetCount()).toBe(before + 1);

		// Empty transactionsFiles array rejected with 400
		expect(
			(
				await preview(
					post({ source: "monarch", bundle: { transactionsFiles: [] } }),
				)
			).status,
		).toBe(400);

		// Malformed CSV rejected with 422 on commit and writes nothing
		const badBundle = {
			transactionsFiles: [
				{ fileName: "bad.csv", contents: "Date,Merchant\n2026-02-01,Cafe" },
			],
		};
		const badCommit = await commit(
			post({ source: "monarch", bundle: badBundle, name: "Broken" }),
		);
		expect(badCommit.status).toBe(422);
		expect(budgetCount()).toBe(before + 1);
	});
});
