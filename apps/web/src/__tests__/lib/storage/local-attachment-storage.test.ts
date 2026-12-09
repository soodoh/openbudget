import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	attachmentStorageKey,
	createAttachmentStorage,
} from "@/lib/storage/attachment-storage";
import { testConfig } from "../../test-config";
import { describeAttachmentStorageContract } from "./attachment-storage-contract";

describeAttachmentStorageContract("local", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "openbudget-storage-"));
	return {
		storage: createAttachmentStorage(testConfig({ dataDir })),
		cleanup: async () => rmSync(dataDir, { recursive: true, force: true }),
	};
});

describe("local AttachmentStorage layout", () => {
	let dataDir: string;

	beforeEach(() => {
		dataDir = mkdtempSync(join(tmpdir(), "openbudget-storage-"));
	});

	afterEach(() => {
		rmSync(dataDir, { recursive: true, force: true });
	});

	it("writes under <dataDir>/attachments/<budgetId>/<attachmentId> with no extra configuration", async () => {
		const storage = createAttachmentStorage(testConfig({ dataDir }));
		const key = attachmentStorageKey("budget-1", "attachment-1");

		await storage.put(key, new TextEncoder().encode("pdf"), "application/pdf");

		expect(
			readFileSync(
				join(dataDir, "attachments", "budget-1", "attachment-1"),
				"utf8",
			),
		).toBe("pdf");
	});

	it("cleans up its temporary file when a write fails", async () => {
		const storage = createAttachmentStorage(testConfig({ dataDir }));
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.error(new Error("connection reset"));
			},
		});

		await expect(
			storage.put("budget-1/attachment-1", body, "image/png"),
		).rejects.toThrow();

		expect(readdirSync(join(dataDir, "attachments", "budget-1"))).toEqual([]);
	});
});
