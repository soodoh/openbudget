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
import { buildZipArchive } from "../lib/zip-fixture";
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
		vi.unstubAllGlobals();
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
			ynabPlans: await handler("@/routes/api/budgets/import.ynab.plans"),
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

		// Preview overrides reach staging; ones it doesn't know are rejected
		const withOverrides = (overrides: object) =>
			post({ source: "monarch", bundle: { ...bundle, overrides } });
		const sapphire = "account:sapphire";
		const anchored = await preview(
			withOverrides({ currentBalances: { [sapphire]: 0 } }),
		);
		expect(await anchored.json()).toMatchObject({
			accounts: [
				{ name: "Checking", sourceBalance: null },
				{ ref: sapphire, balance: 0, sourceBalance: 0, matches: true },
			],
		});
		const zeroBased = await preview(
			withOverrides({
				accountTypes: { [sapphire]: "credit_card" },
				targetMode: "zero_based",
			}),
		);
		expect(await zeroBased.json()).toMatchObject({
			budget: { mode: "zero_based" },
			accounts: [{ type: "checking" }, { type: "credit_card" }],
		});
		for (const overrides of [
			{ currentBalances: { [sapphire]: 1.5 } },
			{ accountTypes: { [sapphire]: "loan" } },
			{ groupKinds: { "group:expenses": "cc_payment" } },
			{ flexBuckets: { gone: "monthly" } },
			{ targetMode: "category" },
			{ mode: "zero_based" },
		])
			expect((await preview(withOverrides(overrides))).status).toBe(400);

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

	it("lists sanitized YNAB plans via POST body PAT, previews, and commits without leaking the PAT", async () => {
		const secretPat = "ynab_route_secret_pat_12345";
		const planId = "550e8400-e29b-41d4-a716-446655440001";
		const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
			if (String(url) === "https://api.ynab.com/v1/plans") {
				return Response.json({
					data: {
						plans: [
							{
								id: planId,
								name: "YNAB Home",
								last_modified_on: "2026-03-10T10:00:00Z",
								currency_format: { iso_code: "USD" },
							},
						],
					},
				});
			}
			if (String(url) === `https://api.ynab.com/v1/plans/${planId}`) {
				return Response.json({
					data: {
						plan: {
							id: planId,
							name: "YNAB Home",
							currency_format: { iso_code: "USD" },
							accounts: [
								{
									id: "acc-1",
									name: "Checking",
									type: "checking",
									on_budget: true,
									closed: false,
									balance: 50_000,
									deleted: false,
								},
							],
							category_groups: [],
							categories: [],
							payees: [],
							transactions: [
								{
									id: "tx-1",
									date: "2026-03-01",
									amount: 50_000,
									cleared: "cleared",
									approved: true,
									account_id: "acc-1",
									deleted: false,
								},
							],
							subtransactions: [],
							months: [],
						},
					},
				});
			}
			return new Response(null, { status: 404 });
		});
		vi.stubGlobal("fetch", fetchMock);

		const { ynabPlans, preview, commit } = await loadHandlers();

		// Missing token -> 400
		expect((await ynabPlans(post({ accessToken: "   " }))).status).toBe(400);

		// Valid PAT in JSON body -> sanitized plan list
		const plansRes = await ynabPlans(post({ accessToken: secretPat }));
		expect(plansRes.status).toBe(200);
		const plansText = await plansRes.text();
		expect(plansText).not.toContain(secretPat);
		expect(JSON.parse(plansText)).toEqual({
			plans: [
				{
					id: planId,
					name: "YNAB Home",
					lastModifiedOn: "2026-03-10T10:00:00Z",
					currencyCode: "USD",
				},
			],
		});

		// Path-traversal planId -> 400
		expect(
			(
				await preview(
					post({
						source: "ynab",
						ynabApi: { accessToken: secretPat, planId: "../evil" },
					}),
				)
			).status,
		).toBe(400);

		// Preview YNAB plan without writing
		const before = budgetCount();
		const previewRes = await preview(
			post({
				source: "ynab",
				ynabApi: { accessToken: secretPat, planId },
			}),
		);
		expect(previewRes.status).toBe(200);
		const previewText = await previewRes.text();
		expect(previewText).not.toContain(secretPat);
		expect(JSON.parse(previewText)).toMatchObject({
			source: "ynab",
			canCommit: true,
			budget: { name: "YNAB Home", mode: "zero_based" },
		});
		expect(budgetCount()).toBe(before);

		// Commit YNAB plan
		const commitRes = await commit(
			post({
				source: "ynab",
				ynabApi: { accessToken: secretPat, planId },
				name: "Imported YNAB Home",
			}),
		);
		expect(commitRes.status).toBe(201);
		const commitText = await commitRes.text();
		expect(commitText).not.toContain(secretPat);
		expect(JSON.parse(commitText)).toMatchObject({
			name: "Imported YNAB Home",
			mode: "zero_based",
		});

		// Signed-out user -> 401 on /ynab/plans
		activeUserId = null;
		const signedOut = await ynabPlans(post({ accessToken: secretPat })).catch(
			(error: unknown) => error,
		);
		expect(signedOut).toBeInstanceOf(Response);
		expect((signedOut as Response).status).toBe(401);
	});

	it("previews and commits a YNAB Export ZIP over the import routes and rejects invalid payloads", async () => {
		const { preview, commit } = await loadHandlers();

		const zipBase64 = buildZipArchive([
			{
				name: "Offline - Plan.csv",
				content:
					'Month,Category Group,Category,Assigned\nMar 2026,Bills,Rent,"$1,200.00"\n',
				method: "store",
			},
			{
				name: "Offline - Register.csv",
				content:
					'Account,Flag,Date,Payee,Category Group,Category,Memo,Outflow,Inflow,Cleared\nChecking,Red,2026-03-01,Landlord,Bills,Rent,March,"$1,200.00","$0.00",Cleared\n',
				method: "store",
			},
		]).toString("base64");

		// Reject conflicting ynabApi + ynabZip payload -> 400
		expect(
			(
				await preview(
					post({
						source: "ynab",
						ynabApi: { accessToken: "pat", planId: "plan-1" },
						ynabZip: { zipBase64 },
					}),
				)
			).status,
		).toBe(400);

		// Reject missing both ynabApi and ynabZip -> 400
		expect((await preview(post({ source: "ynab" }))).status).toBe(400);

		// Preview YNAB Export ZIP without writing
		const before = budgetCount();
		const previewRes = await preview(
			post({
				source: "ynab",
				ynabZip: { fileName: "Offline.zip", zipBase64 },
			}),
		);
		expect(previewRes.status).toBe(200);
		expect(await previewRes.json()).toMatchObject({
			source: "ynab",
			canCommit: true,
			budget: { name: "Offline", currency: "USD", mode: "zero_based" },
			counts: { accounts: 1, tags: 1, assignedMonths: 1 },
		});
		expect(budgetCount()).toBe(before);

		// Commit YNAB Export ZIP -> 201
		const commitRes = await commit(
			post({
				source: "ynab",
				ynabZip: { fileName: "Offline.zip", zipBase64 },
				name: "Offline Migrated",
			}),
		);
		expect(commitRes.status).toBe(201);
		expect(await commitRes.json()).toMatchObject({
			name: "Offline Migrated",
			mode: "zero_based",
		});
		expect(budgetCount()).toBe(before + 1);

		// Corrupt ZIP on commit -> 422 without creating a Budget
		const badCommitRes = await commit(
			post({
				source: "ynab",
				ynabZip: {
					fileName: "broken.zip",
					zipBase64: Buffer.from("not-a-zip").toString("base64"),
				},
				name: "Should Fail",
			}),
		);
		expect(badCommitRes.status).toBe(422);
		expect(budgetCount()).toBe(before + 1);
	});
});
