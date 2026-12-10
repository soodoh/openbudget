import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import {
	ATTACHMENT_DELETION_DRAIN_LIMIT,
	drainAttachmentDeletionQueue,
} from "@/lib/attachments/storage-deletion";
import { AccountService } from "@/lib/services/account-service";
import { AttachmentService } from "@/lib/services/attachment-service";
import { BudgetService } from "@/lib/services/budget-service";
import { TransactionService } from "@/lib/services/transaction-service";
import type {
	AttachmentStorage,
	StoredKey,
	StoredObject,
} from "@/lib/storage/attachment-storage";
import {
	DEFAULT_ATTACHMENT_MAX_BYTES,
	DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
} from "@/server/config";
import { createTestDb } from "../test-utils";

const PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42, 0x42,
]);

/**
 * An in-memory driver that keeps only which keys hold a file; its `delete`
 * fails for the keys in `failing`.
 */
class MemoryStorage implements AttachmentStorage {
	readonly objects = new Set<string>();
	readonly failing = new Set<string>();

	async put(key: string): Promise<void> {
		this.objects.add(key);
	}

	async get(key: string): Promise<StoredObject | null> {
		if (!this.objects.has(key)) return null;
		return {
			body: new ReadableStream({ start: (c) => c.close() }),
			sizeBytes: 0,
		};
	}

	async delete(key: string): Promise<void> {
		if (this.failing.has(key)) throw new Error(`storage offline: ${key}`);
		this.objects.delete(key);
	}

	async listKeys(prefix: string): Promise<StoredKey[]> {
		return [...this.objects]
			.filter((key) => key.startsWith(prefix))
			.map((key) => ({ key, lastModified: new Date(0) }));
	}
}

type Db = ReturnType<typeof createTestDb>;

const queued = (db: Db) =>
	db
		.select({ key: schema.attachmentStorageDeletion.storageKey })
		.from(schema.attachmentStorageDeletion)
		.all()
		.map(({ key }) => key)
		.sort();

describe("Attachment storage deletion queue", () => {
	let db: Db;
	let storage: MemoryStorage;
	let attachments: AttachmentService;
	let ledger: TransactionService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		storage = new MemoryStorage();
		attachments = new AttachmentService(db, storage, {
			maxBytes: DEFAULT_ATTACHMENT_MAX_BYTES,
			maxPerTransaction: DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
		});
		ledger = new TransactionService(db);
	});

	function account(budgetId: string, name: string) {
		return new AccountService(db).create(budgetId, { name, type: "checking" })
			.id;
	}

	function spend(budgetId: string, accountId: string) {
		return ledger.create(budgetId, {
			accountId,
			date: "2026-03-05",
			amount: -1_000,
		}).id;
	}

	async function attach(budgetId: string, transactionId: string) {
		const { id } = await attachments.upload(
			budgetId,
			transactionId,
			{ filename: "receipt.png", bytes: PNG },
			{ userId: "owner", role: "owner" },
		);
		return `${budgetId}/${id}`;
	}

	it("follows the worked example: an account delete keeps a failed key queued for the next drain, and deleting a Fresh Start Budget leaves the archived Budget's files", async () => {
		const budgets = new BudgetService(db);
		const budgetA = budgets.create("owner", { name: "Household" }).id;
		const archived = await attach(
			budgetA,
			spend(budgetA, account(budgetA, "Old")),
		);
		const budgetB = budgets.freshStart("owner", budgetA, {
			name: "Household 2027",
			month: "2027-01",
		}).id;
		const x = account(budgetB, "X");
		const y = account(budgetB, "Y");
		const t1 = spend(budgetB, x);
		const a1 = await attach(budgetB, t1);
		const a2 = await attach(budgetB, t1);
		const a3 = await attach(budgetB, spend(budgetB, y));
		storage.failing.add(a2);

		// Accounts with history are closed rather than deleted through the API,
		// so this is the FK cascade an account delete would run.
		db.delete(schema.financialAccount)
			.where(eq(schema.financialAccount.id, x))
			.run();
		const first = await drainAttachmentDeletionQueue(db, storage);

		expect(first.deleted).toEqual([a1]);
		expect(first.failed.map(({ key }) => key)).toEqual([a2]);
		expect(storage.objects.has(a1)).toBe(false);
		expect(storage.objects.has(a2)).toBe(true);
		expect(storage.objects.has(a3)).toBe(true);
		expect(
			db
				.select()
				.from(schema.transactionAttachment)
				.where(eq(schema.transactionAttachment.transactionId, t1))
				.all(),
		).toEqual([]);
		expect(queued(db)).toEqual([a2]);

		storage.failing.clear();
		const second = await drainAttachmentDeletionQueue(db, storage);
		expect(second).toEqual({ deleted: [a2], failed: [] });
		expect(storage.objects.has(a2)).toBe(false);
		expect(queued(db)).toEqual([]);

		budgets.delete(budgetB);
		await drainAttachmentDeletionQueue(db, storage);
		expect(storage.objects.has(a3)).toBe(false);
		expect([...storage.objects]).toEqual([archived]);
		expect(queued(db)).toEqual([]);
	});

	it("drains idempotently: a second run and a key already gone from storage raise nothing and leave the queue empty", async () => {
		const budgetId = new BudgetService(db).create("owner", {
			name: "Household",
		}).id;
		const transactionId = spend(budgetId, account(budgetId, "Checking"));
		const first = await attach(budgetId, transactionId);
		const second = await attach(budgetId, transactionId);
		storage.objects.delete(second);

		ledger.delete(budgetId, transactionId, "owner");

		expect(queued(db)).toEqual([first, second].sort());
		const drained = await drainAttachmentDeletionQueue(db, storage);
		expect([...drained.deleted].sort()).toEqual([first, second].sort());
		expect(drained.failed).toEqual([]);
		expect(await drainAttachmentDeletionQueue(db, storage)).toEqual({
			deleted: [],
			failed: [],
		});
		expect(queued(db)).toEqual([]);
		expect(storage.objects.size).toBe(0);
	});

	it("deletes at most the 25 oldest queued keys per drain and leaves the rest for the next one", async () => {
		const keys = Array.from(
			{ length: ATTACHMENT_DELETION_DRAIN_LIMIT + 5 },
			(_, i) => `budget/attachment-${String(i).padStart(2, "0")}`,
		);
		for (const key of keys) storage.objects.add(key);
		db.insert(schema.attachmentStorageDeletion)
			.values(
				keys
					.map((storageKey, i) => ({
						storageKey,
						queuedAt: new Date(1_000 + i),
					}))
					.reverse(),
			)
			.run();

		const first = await drainAttachmentDeletionQueue(db, storage);

		expect(ATTACHMENT_DELETION_DRAIN_LIMIT).toBe(25);
		expect(first.deleted).toEqual(keys.slice(0, 25));
		expect(queued(db)).toEqual(keys.slice(25));
		expect([...storage.objects].sort()).toEqual(keys.slice(25));

		const second = await drainAttachmentDeletionQueue(db, storage);
		expect(second.deleted).toEqual(keys.slice(25));
		expect(queued(db)).toEqual([]);
	});

	it("moves keys that fail to the back of the queue, so a full drain's worth of failing keys never blocks a newer key", async () => {
		const failing = Array.from(
			{ length: ATTACHMENT_DELETION_DRAIN_LIMIT },
			(_, i) => `budget/failing-${String(i).padStart(2, "0")}`,
		);
		const healthy = "budget/healthy";
		for (const key of [...failing, healthy]) storage.objects.add(key);
		for (const key of failing) storage.failing.add(key);
		db.insert(schema.attachmentStorageDeletion)
			.values([
				...failing.map((storageKey, i) => ({
					storageKey,
					queuedAt: new Date(1_000 + i),
				})),
				{ storageKey: healthy, queuedAt: new Date(2_000) },
			])
			.run();

		const first = await drainAttachmentDeletionQueue(db, storage);
		expect(first.deleted).toEqual([]);
		expect(first.failed.map(({ key }) => key)).toEqual(failing);

		const second = await drainAttachmentDeletionQueue(db, storage);
		expect(second.deleted).toEqual([healthy]);
		expect(storage.objects.has(healthy)).toBe(false);
		expect(queued(db)).toEqual(failing);
	});

	it("deleting an Attachment through the service removes its file; a storage failure keeps the delete and queues the key", async () => {
		const budgetId = new BudgetService(db).create("owner", {
			name: "Household",
		}).id;
		const transactionId = spend(budgetId, account(budgetId, "Checking"));
		const key = await attach(budgetId, transactionId);
		const [, attachmentId] = key.split("/");
		storage.failing.add(key);
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});

		await attachments.delete(budgetId, attachmentId, "editor");

		expect(attachments.list(budgetId, transactionId)).toEqual([]);
		expect(queued(db)).toEqual([key]);
		expect(logged).toHaveBeenCalled();
		logged.mockRestore();
	});
});
