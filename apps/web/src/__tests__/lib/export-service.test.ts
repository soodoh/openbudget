import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import { generateId } from "@/lib/id";
import {
	ExportService,
	ExportServiceError,
	formatCsvTextCell,
	formatMinorUnitsForCsv,
	neutralizeFormulaInjection,
} from "@/lib/services/export-service";
import { parseCsv } from "@/lib/services/import-service";
import { UserSettingsService } from "@/lib/services/user-settings-service";
import { createTestDb } from "../test-utils";

describe("ExportService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: ExportService;
	let userId: string;
	let budgetId: string;
	let otherBudgetId: string;
	let accountId: string;
	let groupId: string;
	let categoryId: string;
	let payeeId: string;

	beforeEach(() => {
		db = createTestDb();
		service = new ExportService(db);

		userId = generateId();
		budgetId = generateId();
		otherBudgetId = generateId();
		accountId = generateId();
		groupId = generateId();
		categoryId = generateId();
		payeeId = generateId();
		const now = new Date();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "Export User",
				email: "export@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budget)
			.values([
				{
					id: budgetId,
					name: "Main Budget",
					currency: "USD",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: otherBudgetId,
					name: "Other Budget",
					currency: "JPY",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		db.insert(schema.financialAccount)
			.values([
				{
					id: accountId,
					budgetId,
					name: "Main Checking",
					type: "checking",
					onBudget: true,
					sortOrder: 0,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: generateId(),
					budgetId: otherBudgetId,
					name: "Other Account",
					type: "checking",
					onBudget: true,
					sortOrder: 0,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		db.insert(schema.categoryGroup)
			.values({
				id: groupId,
				budgetId,
				name: "Living, Expenses",
				sortOrder: 0,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.category)
			.values({
				id: categoryId,
				groupId,
				name: 'Food & "Dining"',
				sortOrder: 0,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.payee)
			.values({
				id: payeeId,
				budgetId,
				name: "Cafe, Inc.",
				createdAt: now,
				updatedAt: now,
			})
			.run();
	});

	describe("CSV formula neutralization and RFC 4180 escaping", () => {
		it("prefixes dangerous leading characters with a single quote", () => {
			expect(neutralizeFormulaInjection("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
			expect(neutralizeFormulaInjection("+1+1")).toBe("'+1+1");
			expect(neutralizeFormulaInjection("-2+3")).toBe("'-2+3");
			expect(neutralizeFormulaInjection("@SUM(1,2)")).toBe("'@SUM(1,2)");
			expect(neutralizeFormulaInjection("\t=cmd")).toBe("'\t=cmd");
			expect(neutralizeFormulaInjection("\r=cmd")).toBe("'\r=cmd");
			expect(neutralizeFormulaInjection("\n=cmd")).toBe("'\n=cmd");
			expect(neutralizeFormulaInjection("Normal text")).toBe("Normal text");
		});

		it("quotes cells with commas, double quotes, and newlines", () => {
			expect(formatCsvTextCell('Hello, "World"')).toBe('"Hello, ""World"""');
			expect(formatCsvTextCell("=HYPERLINK(1,2)")).toBe('"\'=HYPERLINK(1,2)"');
			expect(formatCsvTextCell("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
			expect(formatCsvTextCell("\n=SUM(A1:A2)")).toBe('"\'\n=SUM(A1:A2)"');
		});

		it("formats large safe integers accurately without floating-point drift", () => {
			expect(formatMinorUnitsForCsv(9007199254740990, "USD")).toBe(
				"90071992547409.90",
			);
			expect(formatMinorUnitsForCsv(-9007199254740990, "USD")).toBe(
				"-90071992547409.90",
			);
			expect(formatMinorUnitsForCsv(9007199254740991, "KWD")).toBe(
				"9007199254740.991",
			);
			expect(formatMinorUnitsForCsv(9007199254740990, "JPY")).toBe(
				"9007199254740990",
			);
			expect(formatMinorUnitsForCsv(5, "USD")).toBe("0.05");
			expect(formatMinorUnitsForCsv(-5, "USD")).toBe("-0.05");
			expect(formatMinorUnitsForCsv(0, "USD")).toBe("0.00");
			expect(formatMinorUnitsForCsv(-0, "USD")).toBe("0.00");
		});
	});

	describe("exportTransactionsCsv", () => {
		it("exports RFC 4180 CSV with escaped text, neutralized formulas, and currency-formatted amounts", () => {
			const evilPayeeId = generateId();
			const now = new Date();
			db.insert(schema.payee)
				.values({
					id: evilPayeeId,
					budgetId,
					name: "=CMD|' /C calc'!A0",
					createdAt: now,
					updatedAt: now,
				})
				.run();

			const tx1Id = generateId();
			const tx2Id = generateId();
			const greenTagId = generateId();
			const redTagId = generateId();
			const bizTagId = generateId();

			db.insert(schema.tag)
				.values([
					{
						id: greenTagId,
						budgetId,
						name: "Green",
						color: "green",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: redTagId,
						budgetId,
						name: "Red",
						color: "red",
						sortOrder: 1,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: bizTagId,
						budgetId,
						name: "Business",
						color: "teal",
						sortOrder: 2,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transaction)
				.values([
					{
						id: tx1Id,
						accountId,
						date: "2026-03-01",
						amount: 250000,
						payeeId,
						categoryId: null,
						memo: "+bonus\nQ1",
						originalStatement: "ACME PAYROLL, INC.",
						cleared: true,
						reconciled: true,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: tx2Id,
						accountId,
						date: "2026-03-05",
						amount: -1250,
						payeeId: evilPayeeId,
						categoryId,
						memo: "@mention, lunch",
						originalStatement: '=RAW,BANK "STMT"',
						cleared: false,
						reconciled: false,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transactionTag)
				.values([
					{ transactionId: tx1Id, tagId: greenTagId },
					{ transactionId: tx2Id, tagId: redTagId },
					{ transactionId: tx2Id, tagId: bizTagId },
				])
				.run();

			const csv = service.exportTransactionsCsv(budgetId, userId);
			expect(csv).toContain("\r\n");
			expect(
				csv.startsWith(
					"Date,Account,Payee,Category,Memo,Outflow,Inflow,Cleared,Reconciled,Tags,Original Statement\r\n",
				),
			).toBe(true);
			const parsed = parseCsv(csv);

			expect(parsed[0]).toEqual([
				"Date",
				"Account",
				"Payee",
				"Category",
				"Memo",
				"Outflow",
				"Inflow",
				"Cleared",
				"Reconciled",
				"Tags",
				"Original Statement",
			]);
			expect(parsed).toHaveLength(3);

			// Row 1: inflow
			expect(parsed[1]).toEqual([
				"2026-03-01",
				"Main Checking",
				"Cafe, Inc.",
				"",
				"'+bonus\nQ1",
				"",
				"2500.00",
				"true",
				"true",
				"Green",
				"ACME PAYROLL, INC.",
			]);

			// Row 2: outflow with formula neutralization, escaped category name, and multiple tags
			expect(parsed[2]).toEqual([
				"2026-03-05",
				"Main Checking",
				"'=CMD|' /C calc'!A0",
				'Food & "Dining"',
				"'@mention, lunch",
				"12.50",
				"",
				"false",
				"false",
				"Red, Business",
				'\'=RAW,BANK "STMT"',
			]);
		});

		it("formats zero-decimal currency (JPY) without decimal places", () => {
			const otherAccounts = db
				.select()
				.from(schema.financialAccount)
				.all()
				.filter((a) => a.budgetId === otherBudgetId);
			db.insert(schema.transaction)
				.values({
					id: generateId(),
					accountId: otherAccounts[0].id,
					date: "2026-03-10",
					amount: -1500,
					createdAt: new Date(),
					updatedAt: new Date(),
				})
				.run();

			const csv = service.exportTransactionsCsv(otherBudgetId, userId);
			const parsed = parseCsv(csv);
			expect(parsed[1][5]).toBe("1500");
			expect(parsed[1][6]).toBe("");
		});

		it("uses RFC 4180 CRLF line endings, leading LF formula guard, and exact large integer formatting", () => {
			const now = new Date();
			db.insert(schema.transaction)
				.values([
					{
						id: generateId(),
						accountId,
						date: "2026-03-01",
						amount: 9007199254740990,
						memo: "\n=CMD()",
						cleared: false,
						reconciled: false,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId,
						date: "2026-03-02",
						amount: -500,
						memo: "Normal",
						cleared: true,
						reconciled: false,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const csv = service.exportTransactionsCsv(budgetId, userId);
			expect(csv).toBe(
				[
					"Date,Account,Payee,Category,Memo,Outflow,Inflow,Cleared,Reconciled,Tags,Original Statement",
					'2026-03-01,Main Checking,,,"\'\n=CMD()",,90071992547409.90,false,false,,',
					"2026-03-02,Main Checking,,,Normal,5.00,,true,false,,",
				].join("\r\n"),
			);
		});
	});

	describe("exportAssignmentsCsv", () => {
		it("exports assignments for all months or a filtered month without corrupting negative numbers", () => {
			const now = new Date();
			db.insert(schema.monthlyBudget)
				.values([
					{
						id: generateId(),
						categoryId,
						month: "2026-02",
						assigned: 50000,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						categoryId,
						month: "2026-03",
						assigned: -2500,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const allCsv = service.exportAssignmentsCsv(budgetId, userId);
			expect(allCsv).toBe(
				[
					"Group,Category,Month,Assigned",
					'"Living, Expenses","Food & ""Dining""",2026-02,500.00',
					'"Living, Expenses","Food & ""Dining""",2026-03,-25.00',
				].join("\r\n"),
			);
			const allRows = parseCsv(allCsv);
			expect(allRows).toEqual([
				["Group", "Category", "Month", "Assigned"],
				["Living, Expenses", 'Food & "Dining"', "2026-02", "500.00"],
				["Living, Expenses", 'Food & "Dining"', "2026-03", "-25.00"],
			]);

			const marchCsv = service.exportAssignmentsCsv(
				budgetId,
				userId,
				"2026-03",
			);
			const marchRows = parseCsv(marchCsv);
			expect(marchRows).toEqual([
				["Group", "Category", "Month", "Assigned"],
				["Living, Expenses", 'Food & "Dining"', "2026-03", "-25.00"],
			]);

			try {
				service.exportAssignmentsCsv(budgetId, userId, "2026-13");
				expect.unreachable("Should have thrown 400");
			} catch (err) {
				expect(err).toBeInstanceOf(ExportServiceError);
				expect((err as ExportServiceError).status).toBe(400);
			}
		});
	});

	describe("exportBackup", () => {
		it("returns a complete budget backup isolated to the requested budget", () => {
			const now = new Date();
			const txId = generateId();

			db.insert(schema.target)
				.values({
					id: generateId(),
					categoryId,
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					dayOfMonth: 31,
					amount: 60000,
					createdAt: now,
					updatedAt: now,
				})
				.run();
			db.insert(schema.targetSnooze)
				.values({
					id: generateId(),
					categoryId,
					month: "2026-03",
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.monthlyBudget)
				.values({
					id: generateId(),
					categoryId,
					month: "2026-03",
					assigned: 60000,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.transaction)
				.values({
					id: txId,
					accountId,
					date: "2026-03-15",
					amount: -10000,
					payeeId,
					originalStatement: "SQ *CAFE INC #12",
					createdAt: now,
					updatedAt: now,
				})
				.run();

			const splitId = generateId();
			const scheduleId = generateId();
			const tagId = generateId();

			db.insert(schema.tag)
				.values({
					id: tagId,
					budgetId,
					name: "Tax",
					color: "purple",
					sortOrder: 0,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.transactionSplit)
				.values({
					id: splitId,
					transactionId: txId,
					categoryId,
					amount: -10000,
					memo: "Split line",
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.scheduledTransaction)
				.values({
					id: scheduleId,
					accountId,
					frequency: "monthly",
					nextDate: "2026-04-01",
					amount: -100000,
					payeeId,
					categoryId,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.transactionTag)
				.values({ transactionId: txId, tagId })
				.run();
			db.insert(schema.transactionSplitTag).values({ splitId, tagId }).run();
			db.insert(schema.scheduledTransactionTag)
				.values({ scheduledTransactionId: scheduleId, tagId })
				.run();

			const backup = service.exportBackup(budgetId, userId);

			expect(backup.budget.id).toBe(budgetId);
			expect(backup.accounts).toHaveLength(1);
			expect(backup.accounts[0].id).toBe(accountId);
			expect(backup.groups).toHaveLength(1);
			expect(backup.categories).toHaveLength(1);
			expect(backup.targets).toMatchObject([
				{
					type: "monthly_funding",
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					dayOfMonth: 31,
				},
			]);
			expect(backup.targetSnoozes).toMatchObject([
				{ categoryId, month: "2026-03" },
			]);
			expect(backup.payees).toHaveLength(1);
			expect(backup.tags).toHaveLength(1);
			expect(backup.transactions).toHaveLength(1);
			expect(backup.transactions[0].originalStatement).toBe("SQ *CAFE INC #12");
			expect(backup.transactionTags).toEqual([{ transactionId: txId, tagId }]);
			expect(backup.splits).toHaveLength(1);
			expect(backup.transactionSplitTags).toEqual([{ splitId, tagId }]);
			expect(backup.scheduledTransactions).toHaveLength(1);
			expect(backup.scheduledTransactionTags).toEqual([
				{ scheduledTransactionId: scheduleId, tagId },
			]);
			expect(backup.monthlyBudgets).toHaveLength(1);
		});

		describe("versioned backup envelope", () => {
			it("wraps the budget data in the current formatVersion with exportedAt and appVersion", () => {
				const before = Date.now();
				const backup = service.exportBackup(budgetId, userId);
				const after = Date.now();

				expect(backup.formatVersion).toBe(BACKUP_FORMAT_VERSION);
				expect(backup.appVersion).toMatch(/^\d+\.\d+\.\d+/);
				expect(new Date(backup.exportedAt).getTime()).toBeGreaterThanOrEqual(
					before,
				);
				expect(new Date(backup.exportedAt).getTime()).toBeLessThanOrEqual(
					after,
				);
				expect(
					Object.keys(JSON.parse(JSON.stringify(backup))).slice(0, 3),
				).toEqual(["formatVersion", "exportedAt", "appVersion"]);
				expect(backup.budget).toMatchObject({
					id: budgetId,
					name: "Main Budget",
					currency: "USD",
				});
			});
		});

		describe("hide amounts gate", () => {
			it("refuses JSON export while Hide Amounts is on, like the CSV exports", () => {
				new UserSettingsService(db).setHideAmounts(userId, true);

				for (const run of [
					() => service.exportBackup(budgetId, userId),
					() => service.exportTransactionsCsv(budgetId, userId),
				]) {
					try {
						run();
						expect.unreachable("Should have thrown 403");
					} catch (err) {
						expect(err).toBeInstanceOf(ExportServiceError);
						expect((err as ExportServiceError).status).toBe(403);
					}
				}
			});

			it("exports again once Hide Amounts is turned off", () => {
				const settings = new UserSettingsService(db);
				settings.setHideAmounts(userId, true);
				settings.setHideAmounts(userId, false);

				expect(service.exportBackup(budgetId, userId).formatVersion).toBe(
					BACKUP_FORMAT_VERSION,
				);
			});

			it("is decided by the requesting user's preference, not other members'", () => {
				const otherUser = generateId();
				db.insert(schema.user)
					.values({
						id: otherUser,
						name: "Other",
						email: "other@example.com",
						emailVerified: false,
					})
					.run();
				new UserSettingsService(db).setHideAmounts(otherUser, true);

				expect(service.exportBackup(budgetId, userId).formatVersion).toBe(
					BACKUP_FORMAT_VERSION,
				);
				expect(() => service.exportBackup(budgetId, otherUser)).toThrow(
					ExportServiceError,
				);
			});
		});

		describe("portability scrubbing", () => {
			it("leaves out everything tied to users, bank links, tokens and memberships", () => {
				const now = new Date();
				const reviewerId = generateId();
				const memberId = generateId();
				const txId = generateId();
				const connectionId = "conn-SECRET-ID";
				const tombstoneExternalId = "synced-tombstone-external-id";
				const syncTombstoneEntityId = "DELTA-SYNC-TOMBSTONE-ENTITY";
				const keptExternalId = "kept-external-id";
				const pendingId = "pending-SECRET-ID";
				const secrets = {
					reviewerEmail: "reviewer-SECRET@example.com",
					memberEmail: "member-SECRET@example.com",
					credentials: "ENCRYPTED-CREDENTIALS-SECRET",
					connectionName: "Bank-Connection-SECRET-Name",
					tokenHash: "TOKEN-HASH-SECRET",
					tokenPrefix: "ob_pat_SECRETPREFIX",
					pendingExternalTx: "PENDING-EXTERNAL-TX-SECRET",
					externalAccount: "EXTERNAL-ACCOUNT-SECRET",
					actorName: "Actor-SECRET-Name",
				};

				db.insert(schema.user)
					.values([
						{
							id: reviewerId,
							name: "Reviewer",
							email: secrets.reviewerEmail,
							emailVerified: false,
						},
						{
							id: memberId,
							name: "Member",
							email: secrets.memberEmail,
							emailVerified: false,
						},
					])
					.run();
				db.insert(schema.budgetMember)
					.values([
						{ id: generateId(), budgetId, userId, role: "owner" },
						{ id: generateId(), budgetId, userId: memberId, role: "editor" },
					])
					.run();
				db.insert(schema.userStarredAccount)
					.values({ userId, accountId })
					.run();
				db.insert(schema.budgetMoveLog)
					.values({
						id: generateId(),
						budgetId,
						month: "2026-03",
						batchId: generateId(),
						kind: "assign",
						targetCategoryId: categoryId,
						amount: 1000,
						actorUserId: memberId,
						actorNameSnapshot: secrets.actorName,
						createdAt: now,
					})
					.run();
				db.insert(schema.personalAccessToken)
					.values({
						id: generateId(),
						userId,
						name: "My token",
						tokenPrefix: secrets.tokenPrefix,
						tokenHash: secrets.tokenHash,
						capability: "read",
						scopeMode: "all_budgets",
					})
					.run();
				db.insert(schema.bankConnection)
					.values({
						id: connectionId,
						budgetId,
						provider: "simplefin",
						displayName: secrets.connectionName,
						encryptedCredentials: secrets.credentials,
						externalAccounts: [
							{
								externalAccountId: secrets.externalAccount,
								name: "Ext",
								institution: "Bank",
								currency: "USD",
								balance: 0,
								balanceDate: "2026-03-01",
							},
						],
					})
					.run();
				db.insert(schema.bankAccountLink)
					.values({
						id: generateId(),
						bankConnectionId: connectionId,
						accountId,
						externalAccountId: secrets.externalAccount,
						syncStartDate: "2026-01-01",
					})
					.run();
				db.insert(schema.pendingTransaction)
					.values({
						id: pendingId,
						accountId,
						bankConnectionId: connectionId,
						externalTransactionId: secrets.pendingExternalTx,
						date: "2026-03-16",
						amount: -500,
						firstSeenAt: now,
						expiresAt: now,
					})
					.run();
				db.insert(schema.syncedTransactionTombstone)
					.values({
						id: generateId(),
						accountId,
						provider: "simplefin",
						externalTransactionId: tombstoneExternalId,
					})
					.run();
				db.insert(schema.syncTombstone)
					.values({
						id: generateId(),
						budgetId,
						entityType: "category",
						entityId: syncTombstoneEntityId,
						deletedRevision: 7,
					})
					.run();
				db.insert(schema.transaction)
					.values({
						id: txId,
						accountId,
						date: "2026-03-15",
						amount: -10000,
						reviewStatus: "needs_review",
						reviewerId,
						reviewNote: "check this",
						bankConnectionId: connectionId,
						externalTransactionId: keptExternalId,
						matchedFromPendingId: pendingId,
						matchState: "matched",
						transferPairSnapshot: { categoryId },
						transferPairUnlinked: true,
						matchedPreviousSnapshot: {
							previous: {
								cleared: false,
								originalStatement: null,
								reviewStatus: "reviewed",
								reviewerId,
							},
							imported: {
								externalTransactionId: keptExternalId,
								date: "2026-03-15",
								amount: -10000,
								originalStatement: null,
								payeeName: null,
								memo: null,
							},
						} as never,
						createdAt: now,
						updatedAt: now,
					})
					.run();

				const backup = service.exportBackup(budgetId, userId);
				const text = JSON.stringify(backup);

				// The budget data itself is still there.
				expect(backup.transactions).toHaveLength(1);
				expect(backup.transactions[0]).toMatchObject({
					id: txId,
					reviewStatus: "needs_review",
					reviewNote: "check this",
				});

				// Bank Sync history is kept: the app still reads it after a restore.
				expect(backup.transactions[0]).toMatchObject({
					externalTransactionId: keptExternalId,
					matchState: "matched",
					matchedFromPendingId: pendingId,
					transferPairSnapshot: { categoryId },
					transferPairUnlinked: true,
				});
				expect(backup.transactions[0].matchedPreviousSnapshot).toMatchObject({
					imported: { externalTransactionId: keptExternalId },
				});
				expect(backup.syncedTransactionTombstones).toEqual([
					expect.objectContaining({
						accountId,
						provider: "simplefin",
						externalTransactionId: tombstoneExternalId,
					}),
				]);

				for (const value of [
					userId,
					reviewerId,
					memberId,
					connectionId,
					...Object.values(secrets),
					syncTombstoneEntityId,
					"export@example.com",
				]) {
					expect(text).not.toContain(value);
				}
			});

			it("never carries a user or Bank Connection reference on any row", () => {
				const reviewerId = generateId();
				const txId = generateId();
				const splitId = generateId();
				const scheduleId = generateId();
				const scheduleSplitId = generateId();
				const tagId = generateId();
				db.insert(schema.user)
					.values({
						id: reviewerId,
						name: "Reviewer",
						email: "reviewer@example.com",
						emailVerified: false,
					})
					.run();
				db.insert(schema.tag)
					.values({ id: tagId, budgetId, name: "Tax", sortOrder: 0 })
					.run();
				db.insert(schema.target)
					.values({
						id: generateId(),
						categoryId,
						cadence: "monthly",
						rolloverBehavior: "set_aside",
						amount: 600,
					})
					.run();
				db.insert(schema.targetSnooze)
					.values({ id: generateId(), categoryId, month: "2026-03" })
					.run();
				db.insert(schema.monthlyBudget)
					.values({
						id: generateId(),
						categoryId,
						month: "2026-03",
						assigned: 600,
					})
					.run();
				db.insert(schema.transaction)
					.values({
						id: txId,
						accountId,
						date: "2026-03-15",
						amount: -1,
						payeeId,
						reviewerId,
					})
					.run();
				db.insert(schema.transactionTag)
					.values({ transactionId: txId, tagId })
					.run();
				db.insert(schema.transactionSplit)
					.values({ id: splitId, transactionId: txId, categoryId, amount: -1 })
					.run();
				db.insert(schema.transactionSplitTag).values({ splitId, tagId }).run();
				db.insert(schema.scheduledTransaction)
					.values({
						id: scheduleId,
						accountId,
						frequency: "monthly",
						nextDate: "2026-04-01",
						amount: -1,
					})
					.run();
				db.insert(schema.scheduledTransactionOccurrence)
					.values({
						scheduledTransactionId: scheduleId,
						occurrenceDate: "2026-03-01",
					})
					.run();
				db.insert(schema.accountBalanceSnapshot)
					.values({
						id: generateId(),
						accountId,
						date: "2026-03-01",
						balance: 1,
					})
					.run();
				const investmentAccountId = generateId();
				db.insert(schema.financialAccount)
					.values({
						id: investmentAccountId,
						budgetId,
						name: "Brokerage",
						type: "inv_brokerage",
						onBudget: false,
						sortOrder: 1,
					})
					.run();
				db.insert(schema.investmentHolding)
					.values({
						id: generateId(),
						accountId: investmentAccountId,
						name: "Index Fund",
						quantity: "10",
						pricingSource: "manual",
						manualPrice: 100,
					})
					.run();
				const loanAccountId = generateId();
				db.insert(schema.financialAccount)
					.values({
						id: loanAccountId,
						budgetId,
						name: "Mortgage",
						type: "loan_mortgage",
						onBudget: false,
						sortOrder: 2,
					})
					.run();
				db.insert(schema.loanAccountProfile)
					.values({ accountId: loanAccountId })
					.run();
				db.insert(schema.investmentTransaction)
					.values({
						id: generateId(),
						accountId: investmentAccountId,
						date: "2026-03-01",
						kind: "contribution",
						totalAmount: 100,
						currency: "USD",
					})
					.run();
				db.insert(schema.scheduledTransactionTag)
					.values({ scheduledTransactionId: scheduleId, tagId })
					.run();
				db.insert(schema.scheduledTransactionSplit)
					.values({
						id: scheduleSplitId,
						scheduledTransactionId: scheduleId,
						categoryId,
						amount: -1,
					})
					.run();
				db.insert(schema.scheduledTransactionSplitTag)
					.values({ splitId: scheduleSplitId, tagId })
					.run();
				db.insert(schema.syncedTransactionTombstone)
					.values({
						id: generateId(),
						accountId,
						provider: "simplefin",
						externalTransactionId: "tombstoned",
					})
					.run();
				const categoryTarget = {
					targetKind: "category" as const,
					targetKey: `category:${categoryId}`,
					categoryId,
				};
				db.insert(schema.forecastPlanEntry)
					.values({
						id: generateId(),
						budgetId,
						...categoryTarget,
						entryKind: "from",
						month: "2026-03",
						amount: 600,
					})
					.run();
				db.insert(schema.forecastRolloverMove)
					.values({
						id: generateId(),
						budgetId,
						fromTargetKind: "flex_budget",
						fromTargetKey: "flex_budget",
						toTargetKind: "category",
						toTargetKey: categoryTarget.targetKey,
						toCategoryId: categoryId,
						month: "2026-03",
						amount: 100,
					})
					.run();
				db.insert(schema.forecastRolloverReset)
					.values({
						id: generateId(),
						budgetId,
						...categoryTarget,
						month: "2026-04",
						balance: 0,
					})
					.run();

				db.insert(schema.transactionRule)
					.values({
						id: generateId(),
						budgetId,
						name: "Needs review",
						priority: 0,
						conditions: [
							{
								field: "originalStatement",
								enabled: true,
								operator: "contains",
								value: "TAX",
							},
							{
								field: "memberAttribution",
								enabled: true,
								operator: "is",
								userIds: [reviewerId],
							},
						],
						actions: {
							classification: { type: "unchanged" },
							addTagIds: [tagId],
							removeTagIds: [],
							setReviewStatus: { status: "needs_review", reviewerId },
							setMemberAttribution: { userId: reviewerId },
						},
						hasWarning: true,
						warningMessage: 'Member "Reviewer" was removed from this Budget.',
					})
					.run();
				const focusedViewId = generateId();
				db.insert(schema.focusedView)
					.values({ id: focusedViewId, budgetId, name: "View", sortOrder: 0 })
					.run();
				db.insert(schema.focusedViewCategory)
					.values({ focusedViewId, categoryId })
					.run();
				db.insert(schema.importMapping)
					.values({
						id: generateId(),
						budgetId,
						name: "Bank CSV",
						fileType: "csv",
						columnMap: { date: "Date" },
					})
					.run();

				const backup = service.exportBackup(budgetId, userId);
				// User references inside JSON rule columns and removed-member warnings
				// naming source members are scrubbed on export.
				const serialized = JSON.stringify(backup);
				expect(serialized).not.toContain(reviewerId);
				expect(serialized).not.toContain("Reviewer");
				expect(backup.transactionRules[0]).toMatchObject({
					conditions: [
						{
							field: "originalStatement",
							enabled: true,
							operator: "contains",
							value: "TAX",
						},
					],
					actions: {
						setReviewStatus: { status: "needs_review", reviewerId: null },
						setMemberAttribution: { userId: null },
					},
					hasWarning: false,
					warningMessage: null,
				});
				const forbidden = new Set([
					"createdBy",
					"reviewerId",
					"userId",
					"actorUserId",
					"bankConnectionId",
				]);
				const leaks: string[] = [];
				const check = (where: string, row: object) => {
					for (const key of Object.keys(row)) {
						if (forbidden.has(key)) leaks.push(`${where}.${key}`);
					}
				};

				// Every table holds a row, so the walk below checks each of them.
				const tables = Object.entries(backup).filter(([, value]) =>
					Array.isArray(value),
				);
				expect(tables).toHaveLength(29);
				for (const [key, rows] of tables) {
					expect(rows, key).not.toHaveLength(0);
					for (const row of rows as object[]) check(key, row);
				}
				check("budget", backup.budget);
				expect(leaks).toEqual([]);
			});
		});

		it("leaves out Market Data keys and settings, and the price and FX caches", () => {
			db.insert(schema.marketDataProviderConfig)
				.values({
					id: generateId(),
					budgetId,
					provider: "tiingo",
					encryptedApiKey: "sealed-tiingo-key",
				})
				.run();
			db.insert(schema.budgetMarketDataSetting)
				.values({
					budgetId,
					frankfurterBaseUrl: "https://fx.private.example",
				})
				.run();
			db.insert(schema.marketPriceCache)
				.values({
					id: generateId(),
					symbol: "CACHED",
					assetKind: "equity",
					provider: "tiingo",
					priceDate: "2026-03-02",
					closePrice: "123.987654",
					currency: "USD",
				})
				.run();
			db.insert(schema.fxRateCache)
				.values({
					id: generateId(),
					baseCurrency: "EUR",
					quoteCurrency: "USD",
					rateDate: "2026-03-02",
					rate: "1.0987654",
					source: "frankfurter",
				})
				.run();

			const text = JSON.stringify(service.exportBackup(budgetId, userId));

			for (const secret of [
				"sealed-tiingo-key",
				"tiingo",
				"fx.private.example",
				"CACHED",
				"123.987654",
				"1.0987654",
			])
				expect(text).not.toContain(secret);
		});

		it("exports large multi-chunk transaction and split tables without spread stack overflow", () => {
			const now = new Date();
			const totalRows = 1200;
			const txValues: Array<typeof schema.transaction.$inferInsert> = [];
			const splitValues: Array<typeof schema.transactionSplit.$inferInsert> =
				[];
			for (let i = 0; i < totalRows; i++) {
				const txId = `tx_${String(i).padStart(5, "0")}`;
				txValues.push({
					id: txId,
					accountId,
					date: "2026-03-15",
					amount: -100,
					createdAt: now,
					updatedAt: now,
				});
				splitValues.push({
					id: `sp_${String(i).padStart(5, "0")}`,
					transactionId: txId,
					categoryId,
					amount: -100,
					createdAt: now,
					updatedAt: now,
				});
			}

			db.transaction((tx) => {
				for (let i = 0; i < txValues.length; i += 200) {
					tx.insert(schema.transaction)
						.values(txValues.slice(i, i + 200))
						.run();
					tx.insert(schema.transactionSplit)
						.values(splitValues.slice(i, i + 200))
						.run();
				}
			});

			const backup = service.exportBackup(budgetId, userId);
			expect(backup.transactions).toHaveLength(totalRows);
			expect(backup.splits).toHaveLength(totalRows);
		});

		it("leaves out Delta Sync revisions, so a write that is undone leaves the export unchanged", () => {
			db.insert(schema.target)
				.values({
					id: generateId(),
					categoryId,
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					amount: 600,
				})
				.run();
			db.insert(schema.monthlyBudget)
				.values({ id: generateId(), categoryId, month: "2026-01", assigned: 1 })
				.run();
			db.insert(schema.tag)
				.values({ id: generateId(), budgetId, name: "Home" })
				.run();
			db.insert(schema.transaction)
				.values({ id: generateId(), accountId, date: "2026-01-02", amount: -1 })
				.run();
			db.insert(schema.scheduledTransaction)
				.values({
					id: generateId(),
					accountId,
					frequency: "monthly",
					nextDate: "2026-02-02",
					amount: -1,
				})
				.run();
			const before = service.exportBackup(budgetId, userId);
			const temporary = generateId();
			db.insert(schema.payee)
				.values({ id: temporary, budgetId, name: "Temporary" })
				.run();
			db.delete(schema.payee).where(eq(schema.payee.id, temporary)).run();

			const after = service.exportBackup(budgetId, userId);

			expect({ ...after, exportedAt: "" }).toEqual({
				...before,
				exportedAt: "",
			});
			expect(after.budget).not.toHaveProperty("revision");
			expect(after.budget).not.toHaveProperty("minRetainedRevision");
			for (const rows of [
				after.accounts,
				after.groups,
				after.categories,
				after.targets,
				after.payees,
				after.tags,
				after.transactions,
				after.scheduledTransactions,
				after.monthlyBudgets,
			]) {
				expect(rows.length).toBeGreaterThan(0);
				for (const row of rows)
					expect(row).not.toHaveProperty("updatedRevision");
			}
		});

		it("throws 404 when budget does not exist", () => {
			try {
				service.exportBackup("non-existent-id", userId);
				expect.unreachable("Should have thrown 404");
			} catch (err) {
				expect(err).toBeInstanceOf(ExportServiceError);
				expect((err as ExportServiceError).status).toBe(404);
			}
		});
	});
});
