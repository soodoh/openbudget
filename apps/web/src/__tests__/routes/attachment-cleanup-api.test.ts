import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { AttachmentService } from "@/lib/services/attachment-service";
import { BudgetService } from "@/lib/services/budget-service";
import { ImportService } from "@/lib/services/import-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { LocalAttachmentStorage } from "@/lib/storage/local-attachment-storage";
import {
	DEFAULT_ATTACHMENT_MAX_BYTES,
	DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
} from "@/server/config";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;

type RouteModule = { Route: { options: { server?: { handlers?: unknown } } } };

async function call(
	modulePath: Promise<RouteModule>,
	method: string,
	params: Record<string, string>,
	body?: unknown,
): Promise<Response> {
	const route = await modulePath;
	const handlers = route.Route.options.server?.handlers as
		| Record<string, Handler>
		| undefined;
	const fn = handlers?.[method];
	if (typeof fn !== "function") throw new Error(`Missing ${method} handler`);
	return fn({
		request: new Request("http://localhost/api", {
			method,
			headers: {
				"x-test-user": "owner",
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
		params,
	});
}

const PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42, 0x42,
]);

/**
 * Every route that removes transactions also removes their Attachments' files
 * from storage, after the delete commits.
 */
describe("Attachment storage cleanup on transaction-removing routes", () => {
	let db: ReturnType<typeof createTestDb>;
	let dataDir: string;
	let budgetId: string;
	let checking: string;
	let savings: string;
	let ledger: TransactionService;
	let attachments: AttachmentService;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		dataDir = mkdtempSync(join(tmpdir(), "openbudget-attachment-cleanup-"));
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		const budgets = new BudgetService(db);
		budgetId = budgets.create("owner", { name: "Household" }).id;
		const accounts = new AccountService(db);
		checking = accounts.create(budgetId, {
			name: "Checking",
			type: "checking",
		}).id;
		savings = accounts.create(budgetId, {
			name: "Savings",
			type: "savings",
		}).id;
		ledger = new TransactionService(db);
		attachments = new AttachmentService(
			db,
			new LocalAttachmentStorage(join(dataDir, "attachments")),
			{
				maxBytes: DEFAULT_ATTACHMENT_MAX_BYTES,
				maxPerTransaction: DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
			},
		);

		mockConfig({ dataDir });
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: async ({ headers }: { headers: Headers }) => {
						const id = headers.get("x-test-user");
						return id ? { user: { id } } : null;
					},
				},
			},
		}));
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
		rmSync(dataDir, { recursive: true, force: true });
	});

	function spend(accountId: string, amount = -1_000, budget = budgetId) {
		return ledger.create(budget, {
			accountId,
			date: "2026-03-05",
			amount,
		}).id;
	}

	async function attach(transactionId: string, budget = budgetId) {
		const { id } = await attachments.upload(
			budget,
			transactionId,
			{ filename: "receipt.png", bytes: PNG },
			{ userId: "owner", role: "owner" },
		);
		const file = join(dataDir, "attachments", budget, id);
		expect(existsSync(file)).toBe(true);
		return file;
	}

	const transactionRoute = () =>
		import("@/routes/api/budgets/$budgetId/transactions/$transactionId");

	it("deleting a transaction removes its Attachments' files and keeps others", async () => {
		const doomed = spend(checking);
		const kept = spend(checking);
		const files = [await attach(doomed), await attach(doomed)];
		const keptFile = await attach(kept);

		const response = await call(transactionRoute(), "DELETE", {
			budgetId,
			transactionId: doomed,
		});

		expect(response.status).toBe(200);
		for (const file of files) expect(existsSync(file)).toBe(false);
		expect(existsSync(keptFile)).toBe(true);
	});

	it("a bulk delete removes the files of every deleted transaction", async () => {
		const first = spend(checking);
		const second = spend(savings);
		const kept = spend(checking);
		const files = [await attach(first), await attach(second)];
		const keptFile = await attach(kept);

		const response = await call(
			import("@/routes/api/budgets/$budgetId/transactions/bulk"),
			"POST",
			{ budgetId },
			{ action: "delete", transactionIds: [first, second] },
		);

		expect(response.status).toBe(200);
		for (const file of files) expect(existsSync(file)).toBe(false);
		expect(existsSync(keptFile)).toBe(true);
	});

	it("a storage failure still answers 2xx and keeps the delete, leaving the keys queued", async () => {
		const first = spend(checking);
		const second = spend(savings);
		const files = [await attach(first), await attach(second)];
		const keys = files.map((file) => `${budgetId}/${file.split("/").at(-1)}`);
		vi.doMock("@/lib/storage/attachment-storage", async (importOriginal) => ({
			...(await importOriginal<
				typeof import("@/lib/storage/attachment-storage")
			>()),
			createAttachmentStorage: () => ({
				delete: async () => {
					throw new Error("storage offline");
				},
			}),
		}));
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});

		try {
			const response = await call(
				import("@/routes/api/budgets/$budgetId/transactions/bulk"),
				"POST",
				{ budgetId },
				{ action: "delete", transactionIds: [first, second] },
			);

			expect(response.status).toBe(200);
			expect(
				db.select({ id: schema.transaction.id }).from(schema.transaction).all(),
			).toEqual([]);
			expect(db.select().from(schema.transactionAttachment).all()).toEqual([]);
			expect(
				db
					.select({ key: schema.attachmentStorageDeletion.storageKey })
					.from(schema.attachmentStorageDeletion)
					.all()
					.map(({ key }) => key)
					.sort(),
			).toEqual(keys.sort());
			for (const file of files) expect(existsSync(file)).toBe(true);
			expect(logged).toHaveBeenCalled();
		} finally {
			logged.mockRestore();
			vi.doUnmock("@/lib/storage/attachment-storage");
		}
	});

	it("unpairing a transfer removes the deleted counterpart's files", async () => {
		const transfer = ledger.create(budgetId, {
			accountId: checking,
			date: "2026-03-05",
			amount: -2_000,
			transferAccountId: savings,
		});
		const counterpart = transfer.transferTransactionId ?? "";
		const counterpartFile = await attach(counterpart);
		const ownFile = await attach(transfer.id);

		const response = await call(
			transactionRoute(),
			"PATCH",
			{ budgetId, transactionId: transfer.id },
			{ transferAccountId: null },
		);

		expect(response.status).toBe(200);
		expect(existsSync(counterpartFile)).toBe(false);
		expect(existsSync(ownFile)).toBe(true);
	});

	function splitTransfer() {
		const groupId = crypto.randomUUID();
		const categoryId = crypto.randomUUID();
		db.insert(schema.categoryGroup)
			.values({ id: groupId, budgetId, name: "Expenses" })
			.run();
		db.insert(schema.category)
			.values({ id: categoryId, groupId, name: "Groceries" })
			.run();
		const parent = ledger.create(budgetId, {
			accountId: checking,
			date: "2026-03-10",
			amount: -10_000,
			splits: [
				{ categoryId, amount: -4_000, memo: "Food" },
				{ categoryId, amount: -6_000, transferAccountId: savings },
			],
		});
		const transferLine = parent.splits.find(
			(line) => line.transferTransactionId,
		);
		if (!transferLine?.transferTransactionId)
			throw new Error("expected a split transfer counterpart");
		const foodLine = parent.splits.find((line) => !line.transferTransactionId);
		if (!foodLine) throw new Error("expected a category split line");
		return {
			parent,
			foodLine,
			transferLine,
			counterpart: transferLine.transferTransactionId,
		};
	}

	it("editing splits to drop a transfer line removes the counterpart's files", async () => {
		const { parent, foodLine, counterpart } = splitTransfer();
		const counterpartFile = await attach(counterpart);
		const parentFile = await attach(parent.id);

		const response = await call(
			transactionRoute(),
			"PATCH",
			{ budgetId, transactionId: parent.id },
			{
				splits: [
					{
						id: foodLine.id,
						categoryId: foodLine.categoryId,
						amount: -10_000,
						memo: "Food",
					},
				],
			},
		);

		expect(response.status).toBe(200);
		expect(ledger.list(budgetId, { accountId: savings }).transactions).toEqual(
			[],
		);
		expect(existsSync(counterpartFile)).toBe(false);
		expect(existsSync(parentFile)).toBe(true);
	});

	it("deleting a confirmed split-transfer counterpart removes its files and keeps the parent's", async () => {
		const { parent, transferLine, counterpart } = splitTransfer();
		const counterpartFile = await attach(counterpart);
		const parentFile = await attach(parent.id);

		const response = await call(
			transactionRoute(),
			"DELETE",
			{ budgetId, transactionId: counterpart },
			{
				confirmedSplitRemovals: [
					{
						splitId: transferLine.id,
						amount: -6_000,
						deletesParent: false,
						parentAccountId: parent.accountId,
						parentDate: parent.date,
					},
				],
			},
		);

		expect(response.status).toBe(200);
		expect(existsSync(counterpartFile)).toBe(false);
		expect(existsSync(parentFile)).toBe(true);
	});

	it("an account with transactions cannot be deleted, so its Attachments' files stay", async () => {
		// Accounts with history are closed, never deleted; the FK cascade from an
		// account delete is covered in attachment-storage-deletion.test.ts.
		const file = await attach(spend(checking));

		const response = await call(
			import("@/routes/api/budgets/$budgetId/accounts/$accountId"),
			"DELETE",
			{ budgetId, accountId: checking },
		);

		expect(response.status).toBe(409);
		expect(existsSync(file)).toBe(true);
	});

	it("deleting a Budget made by a Fresh Start removes its files and leaves the archived Budget's Attachments", async () => {
		const archivedFile = await attach(spend(checking));
		const fresh = new BudgetService(db).freshStart("owner", budgetId, {
			name: "Household 2027",
			month: "2027-01",
		});
		const freshAccount = new AccountService(db).create(fresh.id, {
			name: "Checking",
			type: "checking",
		}).id;
		const freshFile = await attach(
			spend(freshAccount, -500, fresh.id),
			fresh.id,
		);

		const response = await call(
			import("@/routes/api/budgets/$budgetId"),
			"DELETE",
			{ budgetId: fresh.id },
		);

		expect(response.status).toBe(200);
		expect(existsSync(freshFile)).toBe(false);
		expect(existsSync(archivedFile)).toBe(true);
		expect(
			attachments.list(budgetId, ledger.list(budgetId).transactions[0].id),
		).toHaveLength(1);
	});

	it("undoing a Transaction Rule apply removes the files of the counterpart it created", async () => {
		new ImportService(db).commit(budgetId, {
			accountId: checking,
			fileType: "csv",
			contents: "Date,Payee,Amount\n2026-11-03,ONLINE TRANSFER TO SAV,-500.00",
		});
		new TransactionRuleService(db).create(
			budgetId,
			{
				name: "Savings transfers",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "ONLINE TRANSFER TO SAV",
					},
				],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: savings,
					},
				},
			},
			"owner",
		);
		const rules = new TransactionRuleApplyService(db);
		const { previewVersion } = rules.preview(
			budgetId,
			{ ruleId: null },
			"owner",
		);
		const { batchId } = rules.apply(
			budgetId,
			{ ruleId: null, previewVersion },
			"owner",
		);
		const [created] = ledger.list(budgetId, {
			accountId: savings,
		}).transactions;
		const createdFile = await attach(created.id);

		const response = await call(
			import("@/routes/api/budgets/$budgetId/rules/undo"),
			"POST",
			{ budgetId },
			{ batchId },
		);

		expect(response.status).toBe(200);
		expect(ledger.list(budgetId, { accountId: savings }).transactions).toEqual(
			[],
		);
		expect(existsSync(createdFile)).toBe(false);
	});
});
