import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AvatarService } from "@/lib/services/avatar-service";
import type {
	AttachmentStorage,
	StoredKey,
	StoredObject,
} from "@/lib/storage/attachment-storage";
import { createTestDb } from "../test-utils";

class MemoryStorage implements AttachmentStorage {
	readonly files = new Map<string, Uint8Array>();

	async put(key: string, body: Uint8Array | ReadableStream<Uint8Array>) {
		if (body instanceof ReadableStream) throw new Error("bytes only");
		this.files.set(key, body);
	}

	async get(key: string): Promise<StoredObject | null> {
		const bytes = this.files.get(key);
		if (!bytes) return null;
		return {
			body: new ReadableStream({
				start(controller) {
					controller.enqueue(bytes);
					controller.close();
				},
			}),
			sizeBytes: bytes.length,
		};
	}

	async delete(key: string) {
		this.files.delete(key);
	}

	async listKeys(prefix: string): Promise<StoredKey[]> {
		return [...this.files.keys()]
			.filter((key) => key.startsWith(prefix))
			.map((key) => ({ key, lastModified: new Date(0) }));
	}
}

const PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const PDF = new TextEncoder().encode("%PDF-1.7 hello");
const status = (code: number) => expect.objectContaining({ status: code });

describe("AvatarService", () => {
	let db: ReturnType<typeof createTestDb>;
	let storage: MemoryStorage;
	let avatars: AvatarService;

	const profile = (id: string) =>
		db.select().from(schema.user).where(eq(schema.user.id, id)).get();

	beforeEach(() => {
		db = createTestDb();
		storage = new MemoryStorage();
		avatars = new AvatarService(db, storage, { maxBytes: 1024 });
		db.insert(schema.user)
			.values(
				["ana", "bo", "stranger"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values({ id: "b", name: "B", createdBy: "ana" })
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m1", budgetId: "b", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "b", userId: "bo", role: "viewer" },
			])
			.run();
	});

	describe("appearance", () => {
		it("defaults to initials on a deterministic color", () => {
			expect(profile("ana")).toMatchObject({
				avatarMode: "initials_color",
				avatarEmoji: null,
			});
		});

		it("sets an emoji", async () => {
			await avatars.setAppearance("ana", { mode: "emoji", emoji: "🦊" });
			expect(profile("ana")).toMatchObject({
				avatarMode: "emoji",
				avatarEmoji: "🦊",
			});
		});

		it("rejects an emoji mode without one, and text that is not an emoji", async () => {
			await expect(
				avatars.setAppearance("ana", { mode: "emoji", emoji: null }),
			).rejects.toMatchObject({ status: 400 });
			await expect(
				avatars.setAppearance("ana", { mode: "emoji", emoji: "hello world" }),
			).rejects.toMatchObject({ status: 400 });
			await expect(
				avatars.setAppearance("ana", { mode: "emoji", emoji: "" }),
			).rejects.toMatchObject({ status: 400 });
		});

		it("accepts emoji sequences: skin tone, ZWJ family, flag and keycap", async () => {
			for (const emoji of ["👍🏽", "👨‍👩‍👧‍👦", "🇯🇵", "❤️", "1️⃣"]) {
				await avatars.setAppearance("ana", { mode: "emoji", emoji });
				expect(profile("ana")).toMatchObject({ avatarEmoji: emoji });
			}
		});

		it("rejects an emoji stretched by combining marks, and an over-long value", async () => {
			await expect(
				avatars.setAppearance("ana", {
					mode: "emoji",
					emoji: `😀${"\u0301".repeat(5000)}`,
				}),
			).rejects.toMatchObject({ status: 400 });
			// A single grapheme with a combining mark is not a clean emoji.
			await expect(
				avatars.setAppearance("ana", { mode: "emoji", emoji: "😀\u0301" }),
			).rejects.toMatchObject({ status: 400 });
			await expect(
				avatars.setAppearance("ana", { mode: "emoji", emoji: "😀".repeat(17) }),
			).rejects.toMatchObject({ status: 400 });
		});

		it("rejects an unknown mode and uploaded_image without an upload", async () => {
			await expect(
				avatars.setAppearance("ana", { mode: "rainbow" as "emoji" }),
			).rejects.toMatchObject({ status: 400 });
			await expect(
				avatars.setAppearance("ana", { mode: "uploaded_image" }),
			).rejects.toMatchObject({ status: 400 });
		});

		it("goes back to initials and drops a stored upload", async () => {
			await avatars.uploadImage("ana", PNG);
			expect(storage.files.size).toBe(1);
			await avatars.setAppearance("ana", { mode: "initials_color" });
			expect(profile("ana")).toMatchObject({
				avatarMode: "initials_color",
				avatarImageKey: null,
			});
			expect(storage.files.size).toBe(0);
		});
	});

	describe("upload", () => {
		it("stores the image through AttachmentStorage and switches the mode", async () => {
			await avatars.uploadImage("ana", PNG);
			const row = profile("ana");
			expect(row).toMatchObject({
				avatarMode: "uploaded_image",
				avatarImageMimeType: "image/png",
			});
			expect(storage.files.has(row?.avatarImageKey ?? "")).toBe(true);
		});

		it("replaces the previous image", async () => {
			await avatars.uploadImage("ana", PNG);
			await avatars.uploadImage("ana", JPEG);
			expect(storage.files.size).toBe(1);
			expect(profile("ana")?.avatarImageMimeType).toBe("image/jpeg");
		});

		it("refuses empty, oversized and non-image files", async () => {
			await expect(
				avatars.uploadImage("ana", new Uint8Array()),
			).rejects.toMatchObject({ status: 400 });
			await expect(
				avatars.uploadImage("ana", new Uint8Array(2048).fill(1)),
			).rejects.toMatchObject({ status: 413 });
			await expect(avatars.uploadImage("ana", PDF)).rejects.toMatchObject({
				status: 415,
			});
			expect(storage.files.size).toBe(0);
		});
	});

	describe("reading an image", () => {
		it("serves it to the owner and to someone who shares a Budget", async () => {
			await avatars.uploadImage("ana", PNG);
			const own = await avatars.openImage("ana", "ana");
			expect(own.mimeType).toBe("image/png");
			expect(own.file.sizeBytes).toBe(PNG.length);
			const shared = await avatars.openImage("bo", "ana");
			expect(shared.mimeType).toBe("image/png");
		});

		it("hides it from someone who shares no Budget", async () => {
			await avatars.uploadImage("ana", PNG);
			await expect(avatars.openImage("stranger", "ana")).rejects.toMatchObject(
				status(404),
			);
		});

		it("404s when the member has no uploaded image", async () => {
			await expect(avatars.openImage("ana", "bo")).rejects.toMatchObject(
				status(404),
			);
		});
	});
});
