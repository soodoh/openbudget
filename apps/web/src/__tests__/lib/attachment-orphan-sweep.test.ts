import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { sweepAttachmentStorage } from "@/lib/attachments/orphan-sweep";
import { AccountService } from "@/lib/services/account-service";
import { AttachmentService } from "@/lib/services/attachment-service";
import { AvatarService } from "@/lib/services/avatar-service";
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
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date("2026-12-10T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

/**
 * An in-memory driver that records when each key was written; its `delete`
 * fails for the keys in `failing`.
 */
class MemoryStorage implements AttachmentStorage {
	readonly objects = new Map<string, Date>();
	readonly failing = new Set<string>();
	writtenAt = NOW;

	async put(key: string): Promise<void> {
		this.objects.set(key, this.writtenAt);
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
			.filter(([key]) => key.startsWith(prefix))
			.map(([key, lastModified]) => ({ key, lastModified }));
	}

	keys(): string[] {
		return [...this.objects.keys()].sort();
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

describe("sweepAttachmentStorage", () => {
	let db: Db;
	let storage: MemoryStorage;
	let attachments: AttachmentService;
	let budgetId: string;
	let transactionId: string;
	const sweep = () =>
		sweepAttachmentStorage(db, storage, { graceMs: HOUR_MS, now: NOW });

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
		budgetId = new BudgetService(db).create("owner", { name: "Household" }).id;
		const accountId = new AccountService(db).create(budgetId, {
			name: "Checking",
			type: "checking",
		}).id;
		transactionId = new TransactionService(db).create(budgetId, {
			accountId,
			date: "2026-03-05",
			amount: -1_000,
		}).id;
	});

	/** An Attachment with its row and file, the file written `age` ago. */
	async function attach(age: number): Promise<{ id: string; key: string }> {
		storage.writtenAt = ago(age);
		const { id } = await attachments.upload(
			budgetId,
			transactionId,
			{ filename: "receipt.png", bytes: PNG },
			{ userId: "owner", role: "owner" },
		);
		return { id, key: `${budgetId}/${id}` };
	}

	/** A file with no row, as a crashed upload leaves behind. */
	function orphan(name: string, age: number): string {
		const key = `${budgetId}/${name}`;
		storage.objects.set(key, ago(age));
		return key;
	}

	it("follows the worked example: deletes the old orphan and the queued key, keeps the referenced file and the upload in flight, and a second run changes nothing", async () => {
		const k1 = (await attach(2 * DAY_MS)).key;
		const k2 = orphan("k2", 2 * DAY_MS);
		const k3 = orphan("k3", MINUTE_MS);
		// A delete whose drain never ran: the row is gone, the key is queued
		// and the file is still recent.
		const deleted = await attach(MINUTE_MS);
		db.delete(schema.transactionAttachment)
			.where(eq(schema.transactionAttachment.id, deleted.id))
			.run();
		const k4 = deleted.key;
		expect(queued(db)).toEqual([k4]);

		const first = await sweep();

		expect([...first.deleted].sort()).toEqual([k2, k4].sort());
		expect(first.failed).toEqual([]);
		expect(storage.keys()).toEqual([k1, k3].sort());
		expect(queued(db)).toEqual([]);

		const second = await sweep();

		expect(second).toEqual({ deleted: [], failed: [] });
		expect(storage.keys()).toEqual([k1, k3].sort());
	});

	it("moves past a key the driver cannot delete and retries it on the next run", async () => {
		const stuckOrphan = orphan("stuck", 2 * DAY_MS);
		const otherOrphan = orphan("other", 2 * DAY_MS);
		const queuedAttachment = await attach(2 * DAY_MS);
		db.delete(schema.transactionAttachment)
			.where(eq(schema.transactionAttachment.id, queuedAttachment.id))
			.run();
		storage.failing.add(stuckOrphan);
		storage.failing.add(queuedAttachment.key);

		const first = await sweep();

		expect(first.deleted).toEqual([otherOrphan]);
		expect(first.failed.map(({ key }) => key).sort()).toEqual(
			[stuckOrphan, queuedAttachment.key].sort(),
		);
		expect(storage.keys()).toEqual([stuckOrphan, queuedAttachment.key].sort());
		expect(queued(db)).toEqual([queuedAttachment.key]);

		storage.failing.clear();
		const second = await sweep();

		expect([...second.deleted].sort()).toEqual(
			[stuckOrphan, queuedAttachment.key].sort(),
		);
		expect(second.failed).toEqual([]);
		expect(storage.keys()).toEqual([]);
		expect(queued(db)).toEqual([]);
	});

	it("keeps an old file whose row is written after the listing", async () => {
		const late = orphan("late-row", 2 * DAY_MS);
		const list = storage.listKeys.bind(storage);
		storage.listKeys = async (prefix) => {
			const keys = await list(prefix);
			db.insert(schema.transactionAttachment)
				.values({
					id: "late-row",
					budgetId,
					transactionId,
					filename: "receipt.png",
					mimeType: "image/png",
					sizeBytes: PNG.length,
					storageKey: late,
					sha256: "0".repeat(64),
				})
				.run();
			return keys;
		};

		const { deleted } = await sweep();

		expect(deleted).toEqual([]);
		expect(storage.keys()).toEqual([late]);
	});

	it("drains a queue longer than one request-time drain in a single run", async () => {
		const keys = Array.from(
			{ length: 30 },
			(_, i) => `${budgetId}/queued-${i}`,
		);
		db.insert(schema.attachmentStorageDeletion)
			.values(keys.map((storageKey) => ({ storageKey })))
			.run();
		for (const key of keys) storage.objects.set(key, NOW);

		const { deleted } = await sweep();

		expect(deleted).toHaveLength(30);
		expect(storage.keys()).toEqual([]);
		expect(queued(db)).toEqual([]);
	});

	it("keeps an orphan whose age equals graceMs and deletes one older than graceMs", async () => {
		const atBoundary = orphan("at-boundary", HOUR_MS);
		const pastBoundary = orphan("past-boundary", HOUR_MS + 1);

		const { deleted, failed } = await sweep();

		expect(deleted).toEqual([pastBoundary]);
		expect(failed).toEqual([]);
		expect(storage.keys()).toEqual([atBoundary]);
	});

	it("keeps an orphan whose lastModified timestamp is an Invalid Date", async () => {
		const invalidKey = `${budgetId}/invalid-timestamp`;
		storage.objects.set(invalidKey, new Date(Number.NaN));

		const { deleted, failed } = await sweep();

		expect(deleted).toEqual([]);
		expect(failed).toEqual([]);
		expect(storage.keys()).toEqual([invalidKey]);
	});

	it("keeps live Member Avatars, retains failed avatar deletes in the queue, and queues deleted users' avatars", async () => {
		db.insert(schema.user)
			.values({ id: "partner", name: "Partner", email: "partner@example.com" })
			.run();
		const avatars = new AvatarService(db, storage);
		storage.writtenAt = ago(2 * DAY_MS);

		await avatars.uploadImage("owner", PNG);
		await avatars.uploadImage("partner", PNG);
		const ownerFirstKey =
			db
				.select({ key: schema.user.avatarImageKey })
				.from(schema.user)
				.where(eq(schema.user.id, "owner"))
				.get()?.key ?? "";
		const partnerKey =
			db
				.select({ key: schema.user.avatarImageKey })
				.from(schema.user)
				.where(eq(schema.user.id, "partner"))
				.get()?.key ?? "";
		expect(ownerFirstKey).toMatch(/^avatars\/owner\//);
		expect(partnerKey).toMatch(/^avatars\/partner\//);

		// Live avatars older than graceMs are never swept away.
		expect(await sweep()).toEqual({ deleted: [], failed: [] });
		expect(storage.keys()).toEqual([ownerFirstKey, partnerKey].sort());

		// Replacing an avatar while storage delete fails keeps the old key queued.
		storage.failing.add(ownerFirstKey);
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		await avatars.uploadImage("owner", PNG);
		expect(logged).toHaveBeenCalledWith(
			expect.stringContaining("Could not delete Attachment file"),
			expect.any(Error),
		);
		logged.mockRestore();
		const ownerSecondKey =
			db
				.select({ key: schema.user.avatarImageKey })
				.from(schema.user)
				.where(eq(schema.user.id, "owner"))
				.get()?.key ?? "";
		expect(queued(db)).toEqual([ownerFirstKey]);

		// Deleting a user row fires the SQLite trigger to queue their avatar key.
		db.delete(schema.user).where(eq(schema.user.id, "partner")).run();
		expect(queued(db)).toEqual([ownerFirstKey, partnerKey].sort());

		storage.failing.clear();
		const cleaned = await sweep();
		expect([...cleaned.deleted].sort()).toEqual(
			[ownerFirstKey, partnerKey].sort(),
		);
		expect(storage.keys()).toEqual([ownerSecondKey]);
		expect(queued(db)).toEqual([]);
	});
});
