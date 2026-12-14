import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	AttachmentStorage,
	StoredKey,
} from "@/lib/storage/attachment-storage";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date("2026-12-10T12:00:00.000Z");
const intervalMs = 1_000;

/** An in-memory driver holding orphaned files with explicit timestamps. */
function orphanStorage() {
	const objects = new Map<string, Date>();
	const listKeys = vi.fn(
		async (prefix: string): Promise<StoredKey[]> =>
			[...objects]
				.filter(([key]) => key.startsWith(prefix))
				.map(([key, lastModified]) => ({ key, lastModified })),
	);
	const deleteObject = vi.fn(async (key: string) => {
		objects.delete(key);
	});
	const storage: AttachmentStorage = {
		put: async (key) => {
			objects.set(key, new Date());
		},
		get: async () => null,
		delete: deleteObject,
		listKeys,
	};
	return { storage, objects, listKeys, deleteObject };
}

async function loadSweep(
	orphanSweepIntervalMs: number,
	orphanSweepGraceMs = HOUR_MS,
) {
	mockConfig({
		attachments: { orphanSweepIntervalMs, orphanSweepGraceMs },
	});
	return import("@/lib/attachments/orphan-sweep");
}

describe("startAttachmentOrphanSweep", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/server/config");
	});

	it("never sweeps when the interval is 0", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(0);
		const { storage, objects, listKeys } = orphanStorage();
		objects.set("budget/orphan", new Date(0));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		await vi.advanceTimersByTimeAsync(24 * HOUR_MS);
		stop();

		expect(listKeys).not.toHaveBeenCalled();
		expect([...objects.keys()]).toEqual(["budget/orphan"]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("waits one interval after startup, then sweeps on every interval until stopped", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects, listKeys } = orphanStorage();
		objects.set("budget/existing-before-start", new Date(0));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		await vi.advanceTimersByTimeAsync(0);
		expect(listKeys).not.toHaveBeenCalled();
		expect([...objects.keys()]).toEqual(["budget/existing-before-start"]);

		await vi.advanceTimersByTimeAsync(intervalMs - 1);
		expect(listKeys).not.toHaveBeenCalled();
		expect([...objects.keys()]).toEqual(["budget/existing-before-start"]);

		await vi.advanceTimersByTimeAsync(1);
		expect([...objects.keys()]).toEqual([]);

		objects.set("budget/crashed-later", new Date(0));
		await vi.advanceTimersByTimeAsync(intervalMs);
		expect([...objects.keys()]).toEqual([]);

		stop();
		objects.set("budget/after-shutdown", new Date(0));
		await vi.advanceTimersByTimeAsync(intervalMs);
		expect([...objects.keys()]).toEqual(["budget/after-shutdown"]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("honors the configured orphanSweepGraceMs", async () => {
		const customGraceMs = 5_000;
		const { startAttachmentOrphanSweep } = await loadSweep(
			intervalMs,
			customGraceMs,
		);
		const { storage, objects } = orphanStorage();
		const firstTickAt = NOW.getTime() + intervalMs;
		objects.set("budget/within-grace", new Date(firstTickAt - customGraceMs));
		objects.set("budget/past-grace", new Date(firstTickAt - customGraceMs - 1));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		try {
			await vi.advanceTimersByTimeAsync(intervalMs);
			expect([...objects.keys()]).toEqual(["budget/within-grace"]);
		} finally {
			stop();
		}
	});

	it("logs a failed sweep and runs again on the next interval", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects, listKeys } = orphanStorage();
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		listKeys.mockRejectedValueOnce(new Error("bucket unreachable"));
		objects.set("budget/orphan", new Date(0));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		try {
			await vi.advanceTimersByTimeAsync(intervalMs);
			expect([...objects.keys()]).toEqual(["budget/orphan"]);
			expect(error).toHaveBeenCalledWith(
				"Attachment orphan sweep failed",
				expect.any(Error),
			);

			await vi.advanceTimersByTimeAsync(intervalMs);
			expect([...objects.keys()]).toEqual([]);
		} finally {
			stop();
			error.mockRestore();
		}
	});

	it("logs per-key deletion failures via console.error", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects, deleteObject } = orphanStorage();
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const keyError = new Error("access denied");
		deleteObject.mockRejectedValueOnce(keyError);
		objects.set("budget/stuck", new Date(0));
		objects.set("budget/deletable", new Date(0));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		try {
			await vi.advanceTimersByTimeAsync(intervalMs);
			expect([...objects.keys()]).toEqual(["budget/stuck"]);
			expect(error).toHaveBeenCalledWith(
				"Could not delete Attachment file budget/stuck; the next sweep retries it",
				keyError,
			);

			await vi.advanceTimersByTimeAsync(intervalMs);
			expect([...objects.keys()]).toEqual([]);
		} finally {
			stop();
			error.mockRestore();
		}
	});

	it("keeps retrying a key the driver never deletes, but logs it on a backing-off schedule", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects, deleteObject } = orphanStorage();
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		deleteObject.mockRejectedValue(new Error("access denied"));
		objects.set("budget/stuck", new Date(0));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		try {
			await vi.advanceTimersByTimeAsync(70 * intervalMs);

			expect(deleteObject).toHaveBeenCalledTimes(70);
			expect([...objects.keys()]).toEqual(["budget/stuck"]);
			const messages = error.mock.calls.map(([message]) => message);
			expect(messages).toEqual(
				[1, 2, 4, 8, 16, 32, 64].map((sweeps) =>
					sweeps === 1
						? "Could not delete Attachment file budget/stuck; the next sweep retries it"
						: `Could not delete Attachment file budget/stuck (failed ${sweeps} sweeps in a row); the next sweep retries it`,
				),
			);
		} finally {
			stop();
			error.mockRestore();
		}
	});

	it("logs a key again from its first failure after it has been deleted and then fails anew", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects, deleteObject } = orphanStorage();
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		deleteObject.mockRejectedValueOnce(new Error("a"));
		deleteObject.mockRejectedValueOnce(new Error("b"));
		deleteObject.mockRejectedValueOnce(new Error("c"));
		objects.set("budget/stuck", new Date(0));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		try {
			// Failed sweeps 1 and 2 log; sweep 3 fails silently; sweep 4 deletes.
			await vi.advanceTimersByTimeAsync(4 * intervalMs);
			expect([...objects.keys()]).toEqual([]);
			expect(error).toHaveBeenCalledTimes(2);

			// The same key fails anew: the count restarted, so it logs at once.
			objects.set("budget/stuck", new Date(0));
			deleteObject.mockRejectedValueOnce(new Error("d"));
			await vi.advanceTimersByTimeAsync(intervalMs);
			expect(error).toHaveBeenCalledTimes(3);
			expect(error).toHaveBeenLastCalledWith(
				"Could not delete Attachment file budget/stuck; the next sweep retries it",
				expect.any(Error),
			);
		} finally {
			stop();
			error.mockRestore();
		}
	});

	it("skips an overlapping tick while a sweep is already running", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects, listKeys } = orphanStorage();
		let resolveFirstList: ((keys: StoredKey[]) => void) | undefined;
		const firstList = new Promise<StoredKey[]>((resolve) => {
			resolveFirstList = resolve;
		});
		listKeys.mockReturnValueOnce(firstList);
		objects.set("budget/orphan", new Date(0));

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		try {
			await vi.advanceTimersByTimeAsync(intervalMs);
			expect(listKeys).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(2 * intervalMs);
			expect(listKeys).toHaveBeenCalledTimes(1);
			expect([...objects.keys()]).toEqual(["budget/orphan"]);

			resolveFirstList?.([{ key: "budget/orphan", lastModified: new Date(0) }]);
			await vi.advanceTimersByTimeAsync(0);
			expect([...objects.keys()]).toEqual([]);

			objects.set("budget/after-finish", new Date(0));
			await vi.advanceTimersByTimeAsync(intervalMs);
			expect(listKeys).toHaveBeenCalledTimes(2);
			expect([...objects.keys()]).toEqual([]);
		} finally {
			stop();
		}
	});
});
