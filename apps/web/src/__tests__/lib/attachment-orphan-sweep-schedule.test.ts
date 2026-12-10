import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	AttachmentStorage,
	StoredKey,
} from "@/lib/storage/attachment-storage";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const HOUR_MS = 60 * 60 * 1000;
const intervalMs = 1_000;

/** A driver holding only files written long ago, none with a row. */
function orphanStorage() {
	const objects = new Set<string>();
	const listKeys = vi.fn(
		async (prefix: string): Promise<StoredKey[]> =>
			[...objects]
				.filter((key) => key.startsWith(prefix))
				.map((key) => ({ key, lastModified: new Date(0) })),
	);
	const storage: AttachmentStorage = {
		put: async (key) => {
			objects.add(key);
		},
		get: async () => null,
		delete: async (key) => {
			objects.delete(key);
		},
		listKeys,
	};
	return { storage, objects, listKeys };
}

async function loadSweep(orphanSweepIntervalMs: number) {
	mockConfig({
		attachments: { orphanSweepIntervalMs, orphanSweepGraceMs: HOUR_MS },
	});
	return import("@/lib/attachments/orphan-sweep");
}

describe("startAttachmentOrphanSweep", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/server/config");
	});

	it("never sweeps when the interval is 0", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(0);
		const { storage, objects, listKeys } = orphanStorage();
		objects.add("budget/orphan");

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		await vi.advanceTimersByTimeAsync(24 * HOUR_MS);
		stop();

		expect(listKeys).not.toHaveBeenCalled();
		expect([...objects]).toEqual(["budget/orphan"]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("sweeps at startup and on every interval until stopped", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects } = orphanStorage();
		objects.add("budget/crashed-before-start");

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		await vi.advanceTimersByTimeAsync(0);
		expect([...objects]).toEqual([]);

		objects.add("budget/crashed-later");
		await vi.advanceTimersByTimeAsync(intervalMs);
		expect([...objects]).toEqual([]);

		stop();
		objects.add("budget/after-shutdown");
		await vi.advanceTimersByTimeAsync(intervalMs);
		expect([...objects]).toEqual(["budget/after-shutdown"]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("logs a failed sweep and runs again on the next interval", async () => {
		const { startAttachmentOrphanSweep } = await loadSweep(intervalMs);
		const { storage, objects, listKeys } = orphanStorage();
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		listKeys.mockRejectedValueOnce(new Error("bucket unreachable"));
		objects.add("budget/orphan");

		const stop = startAttachmentOrphanSweep(createTestDb(), storage);
		try {
			await vi.advanceTimersByTimeAsync(0);
			expect([...objects]).toEqual(["budget/orphan"]);
			expect(error).toHaveBeenCalledWith(
				"Attachment orphan sweep failed",
				expect.any(Error),
			);

			await vi.advanceTimersByTimeAsync(intervalMs);
			expect([...objects]).toEqual([]);
		} finally {
			stop();
			error.mockRestore();
		}
	});
});
