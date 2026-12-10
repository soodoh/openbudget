import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AttachmentStorage } from "@/lib/storage/attachment-storage";

export interface StorageHarness {
	readonly storage: AttachmentStorage;
	cleanup(): Promise<void>;
}

const bytesOf = (text: string) => new TextEncoder().encode(text);

async function read(storage: AttachmentStorage, key: string) {
	const object = await storage.get(key);
	if (!object) return null;
	return {
		text: new TextDecoder().decode(await new Response(object.body).bytes()),
		sizeBytes: object.sizeBytes,
	};
}

/** A body that sends `first`, then fails, as a dropped upload would. */
function failingStream(first: string): ReadableStream<Uint8Array> {
	let sent = false;
	return new ReadableStream({
		pull(controller) {
			if (!sent) {
				sent = true;
				controller.enqueue(bytesOf(first));
				return;
			}
			controller.error(new Error("connection reset"));
		},
	});
}

/**
 * The behavior every `AttachmentStorage` driver must share. Each driver's
 * test file calls this with a factory for a fresh, empty store.
 */
export function describeAttachmentStorageContract(
	driverName: string,
	createHarness: () => Promise<StorageHarness>,
): void {
	describe(`${driverName} AttachmentStorage contract`, () => {
		let harness: StorageHarness;
		let storage: AttachmentStorage;

		beforeEach(async () => {
			harness = await createHarness();
			storage = harness.storage;
		});

		afterEach(async () => {
			await harness.cleanup();
		});

		it("round-trips put, get, list and delete", async () => {
			const before = Date.now();
			await storage.put(
				"budget-a/att-1",
				bytesOf("scanned bytes"),
				"image/png",
			);

			expect(await read(storage, "budget-a/att-1")).toEqual({
				text: "scanned bytes",
				sizeBytes: 13,
			});
			const listed = await storage.listKeys("");
			expect(listed.map((entry) => entry.key)).toEqual(["budget-a/att-1"]);
			expect(listed[0].lastModified).toBeInstanceOf(Date);
			expect(listed[0].lastModified.getTime()).toBeGreaterThanOrEqual(
				before - 2000,
			);
			expect(listed[0].lastModified.getTime()).toBeLessThanOrEqual(
				Date.now() + 2000,
			);

			await storage.delete("budget-a/att-1");
			expect(await storage.get("budget-a/att-1")).toBeNull();
			expect(await storage.listKeys("")).toEqual([]);
		});

		it("accepts a streamed body", async () => {
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(bytesOf("part one, "));
					controller.enqueue(bytesOf("part two"));
					controller.close();
				},
			});
			await storage.put("budget-a/att-1", body, "application/pdf");

			expect(await read(storage, "budget-a/att-1")).toEqual({
				text: "part one, part two",
				sizeBytes: 18,
			});
		});

		it("replaces an object put again under the same key", async () => {
			await storage.put("budget-a/att-1", bytesOf("old"), "image/png");
			await storage.put("budget-a/att-1", bytesOf("newer"), "image/png");

			expect(await read(storage, "budget-a/att-1")).toEqual({
				text: "newer",
				sizeBytes: 5,
			});
		});

		it("returns null for a missing key and treats deleting one as a no-op", async () => {
			expect(await storage.get("budget-a/missing")).toBeNull();
			await expect(storage.delete("budget-a/missing")).resolves.toBeUndefined();
			await expect(
				storage.delete("no-such-budget/missing"),
			).resolves.toBeUndefined();
		});

		it("lists only the keys under a prefix", async () => {
			await storage.put("budget-a/att-1", bytesOf("1"), "image/png");
			await storage.put("budget-a/att-2", bytesOf("2"), "image/png");
			await storage.put("budget-b/att-3", bytesOf("3"), "image/png");

			const keys = async (prefix: string) =>
				(await storage.listKeys(prefix)).map((entry) => entry.key).sort();
			expect(await keys("budget-a/")).toEqual([
				"budget-a/att-1",
				"budget-a/att-2",
			]);
			expect(await keys("budget-b/")).toEqual(["budget-b/att-3"]);
			expect(await keys("budget-c/")).toEqual([]);
			expect(await keys("")).toEqual([
				"budget-a/att-1",
				"budget-a/att-2",
				"budget-b/att-3",
			]);
		});

		it("leaves no partial object at the key when a write fails part-way", async () => {
			await expect(
				storage.put("budget-a/att-1", failingStream("half a fi"), "image/png"),
			).rejects.toThrow();

			expect(await storage.get("budget-a/att-1")).toBeNull();
			expect(await storage.listKeys("")).toEqual([]);
		});

		it("keeps the previous object when a replacing write fails part-way", async () => {
			await storage.put("budget-a/att-1", bytesOf("complete"), "image/png");
			await expect(
				storage.put("budget-a/att-1", failingStream("trunc"), "image/png"),
			).rejects.toThrow();

			expect(await read(storage, "budget-a/att-1")).toEqual({
				text: "complete",
				sizeBytes: 8,
			});
		});

		it.each([
			"",
			"../escape",
			"budget-a/../../escape",
			"/absolute",
			"budget-a//att-1",
			"budget-a/.",
			"budget-a\\att-1",
			"budget-a/att 1",
			"budget-a/att-1/",
		])("refuses the unsafe key %j", async (key) => {
			await expect(storage.put(key, bytesOf("x"), "image/png")).rejects.toThrow(
				"Invalid storage key",
			);
			await expect(storage.get(key)).rejects.toThrow("Invalid storage key");
			await expect(storage.delete(key)).rejects.toThrow("Invalid storage key");
		});
	});
}
