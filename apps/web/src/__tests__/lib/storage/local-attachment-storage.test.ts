import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	attachmentStorageKey,
	createAttachmentStorage,
} from "@/lib/storage/attachment-storage";
import { STALE_TEMP_FILE_MS } from "@/lib/storage/local-attachment-storage";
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

	it("removes temporary files a crashed write left behind once they are an hour old", async () => {
		const storage = createAttachmentStorage(testConfig({ dataDir }));
		const key = attachmentStorageKey("budget-1", "attachment-1");
		await storage.put(key, new TextEncoder().encode("pdf"), "application/pdf");
		const budgetDir = join(dataDir, "attachments", "budget-1");
		mkdirSync(budgetDir, { recursive: true });
		const crashed = ".00000000-0000-4000-8000-000000000001.tmp";
		const inFlight = ".00000000-0000-4000-8000-000000000002.tmp";
		writeFileSync(join(budgetDir, crashed), "half a file");
		writeFileSync(join(budgetDir, inFlight), "still writing");
		const overAnHourAgo = new Date(Date.now() - STALE_TEMP_FILE_MS - 60_000);
		utimesSync(join(budgetDir, crashed), overAnHourAgo, overAnHourAgo);

		const keys = await storage.listKeys("");

		expect(keys.map((stored) => stored.key)).toEqual([key]);
		expect(readdirSync(budgetDir).sort()).toEqual([inFlight, "attachment-1"]);
	});
});
