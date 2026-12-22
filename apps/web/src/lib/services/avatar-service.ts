import { and, eq, exists } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { attachmentStorageDeletion, budgetMember, user } from "@/db/schema";
import { detectAttachmentType } from "@/lib/attachments/file-type";
import { formatBytes } from "@/lib/attachments/limits";
import { deleteQueuedAttachmentFiles } from "@/lib/attachments/storage-deletion";
import {
	AVATAR_EMOJI_MAX_CODE_POINTS,
	type AvatarAppearanceInput,
	avatarAppearanceInput,
	type MemberAvatarDto,
} from "@/lib/contracts/budget";
import { generateId } from "@/lib/id";
import {
	type LedgerDb,
	ledgerInput,
	ServiceError,
} from "@/lib/services/payee-service";
import {
	type AttachmentStorage,
	avatarStorageKey,
	createAttachmentStorage,
	type StoredObject,
} from "@/lib/storage/attachment-storage";
import type { AppConfig } from "@/server/config";

/** The image types a Member Avatar accepts: what every browser draws in an `<img>`. */
const AVATAR_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type AvatarImageType = (typeof AVATAR_IMAGE_TYPES)[number];

export {
	type AvatarAppearanceInput,
	avatarAppearanceInput,
} from "@/lib/contracts/budget";

export interface AvatarLimits {
	maxBytes: number;
}

/** An uploaded avatar is small; 512 KiB is plenty for a face. */
export const DEFAULT_AVATAR_LIMITS: AvatarLimits = { maxBytes: 512 * 1024 };

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** One pictographic element: optional variation selector or skin tone, and tag characters (subdivision flags). */
const PICTOGRAPHIC_ELEMENT =
	"\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?[\\u{E0020}-\\u{E007F}]*";
/** Anchored: pictographs joined by ZWJ only, so a combining mark can't ride along. */
const PICTOGRAPHIC_EMOJI = new RegExp(
	`^${PICTOGRAPHIC_ELEMENT}(?:\\u200D${PICTOGRAPHIC_ELEMENT})*$`,
	"u",
);
const FLAG_EMOJI = /^\p{Regional_Indicator}{2}$/u;
const KEYCAP_EMOJI = /^[0-9#*]\uFE0F?\u20E3$/u;

/** One emoji (a grapheme such as a flag or a family counts as one). */
export function isSingleEmoji(value: string): boolean {
	if ([...value].length > AVATAR_EMOJI_MAX_CODE_POINTS) return false;
	const parts = [...graphemes.segment(value)];
	return (
		parts.length === 1 &&
		(PICTOGRAPHIC_EMOJI.test(value) ||
			FLAG_EMOJI.test(value) ||
			KEYCAP_EMOJI.test(value))
	);
}

/**
 * Member Avatars: initials on a deterministic color (the default), an emoji,
 * or an uploaded image. The image lives in `AttachmentStorage` (ADR-0003) and
 * is served only to its owner and to members of a Budget they share.
 */
export class AvatarService {
	constructor(
		private readonly db: LedgerDb,
		private readonly storage: AttachmentStorage,
		private readonly limits: AvatarLimits = DEFAULT_AVATAR_LIMITS,
	) {}

	/** What the signed-in member's avatar editor shows. */
	getProfile(userId: string): MemberAvatarDto {
		const row = this.requireUser(userId);
		return {
			userId: row.id,
			name: row.name,
			avatarMode: row.avatarMode,
			avatarEmoji: row.avatarEmoji,
			hasAvatarImage: row.avatarImageKey !== null,
		};
	}

	async setAppearance(
		userId: string,
		rawInput: AvatarAppearanceInput,
	): Promise<void> {
		const input = ledgerInput(avatarAppearanceInput, rawInput);
		const current = this.requireUser(userId);
		if (input.mode === "emoji") {
			const emoji = input.emoji?.trim();
			if (!emoji || !isSingleEmoji(emoji))
				throw new ServiceError(400, "Choose a single emoji");
			this.db
				.update(user)
				.set({ avatarMode: "emoji", avatarEmoji: emoji })
				.where(eq(user.id, userId))
				.run();
			return;
		}
		if (input.mode === "uploaded_image") {
			if (!current.avatarImageKey)
				throw new ServiceError(400, "Upload an image first");
			this.db
				.update(user)
				.set({ avatarMode: "uploaded_image" })
				.where(eq(user.id, userId))
				.run();
			return;
		}
		// Initials: forget the emoji and drop any stored upload. The user update
		// trigger queues `current.avatarImageKey` in `attachment_storage_deletion`.
		this.db
			.update(user)
			.set({
				avatarMode: "initials_color",
				avatarEmoji: null,
				avatarImageKey: null,
				avatarImageMimeType: null,
			})
			.where(eq(user.id, userId))
			.run();
		if (current.avatarImageKey) {
			await deleteQueuedAttachmentFiles(this.db, this.storage);
		}
	}

	async uploadImage(userId: string, bytes: Uint8Array): Promise<void> {
		const current = this.requireUser(userId);
		if (bytes.length === 0) throw new ServiceError(400, "The file is empty.");
		if (bytes.length > this.limits.maxBytes)
			throw new ServiceError(
				413,
				`Avatar images can be at most ${formatBytes(this.limits.maxBytes)}.`,
				{ maxBytes: this.limits.maxBytes },
			);
		const detected = detectAttachmentType(bytes);
		const mimeType = AVATAR_IMAGE_TYPES.find((type) => type === detected);
		if (!mimeType)
			throw new ServiceError(415, "Upload a JPEG, PNG or WebP image.");
		const key = avatarStorageKey(userId, generateId());
		await this.storage.put(key, bytes, mimeType);
		try {
			const updated = this.db
				.update(user)
				.set({
					avatarMode: "uploaded_image",
					avatarImageKey: key,
					avatarImageMimeType: mimeType,
				})
				.where(eq(user.id, userId))
				.returning({ id: user.id })
				.get();
			if (!updated) throw new ServiceError(404, "User not found");
		} catch (error) {
			await this.queueAndDrain(key);
			throw error;
		}
		if (current.avatarImageKey) {
			await deleteQueuedAttachmentFiles(this.db, this.storage);
		}
	}

	/** The image of `ownerId`, for `requesterId`: themselves or a fellow member. */
	async openImage(
		requesterId: string,
		ownerId: string,
	): Promise<{ file: StoredObject; mimeType: AvatarImageType }> {
		const owner = this.db
			.select({
				key: user.avatarImageKey,
				mimeType: user.avatarImageMimeType,
			})
			.from(user)
			.where(eq(user.id, ownerId))
			.get();
		const mimeType = AVATAR_IMAGE_TYPES.find(
			(type) => type === owner?.mimeType,
		);
		if (!owner?.key || !mimeType || !this.canSee(requesterId, ownerId))
			throw new ServiceError(404, "Avatar not found");
		const file = await this.storage.get(owner.key);
		if (!file) throw new ServiceError(404, "Avatar not found");
		return { file, mimeType };
	}

	/** Whether the two users are the same, or members of one Budget. */
	private canSee(requesterId: string, ownerId: string): boolean {
		if (requesterId === ownerId) return true;
		const theirs = alias(budgetMember, "their_membership");
		return (
			this.db
				.select({ id: budgetMember.id })
				.from(budgetMember)
				.where(
					and(
						eq(budgetMember.userId, requesterId),
						exists(
							this.db
								.select({ id: theirs.id })
								.from(theirs)
								.where(
									and(
										eq(theirs.budgetId, budgetMember.budgetId),
										eq(theirs.userId, ownerId),
									),
								),
						),
					),
				)
				.get() !== undefined
		);
	}

	private requireUser(userId: string) {
		const row = this.db.select().from(user).where(eq(user.id, userId)).get();
		if (!row) throw new ServiceError(404, "User not found");
		return row;
	}

	/** Queues an unwritten upload key in `attachment_storage_deletion`, then drains. */
	private async queueAndDrain(key: string): Promise<void> {
		try {
			this.db
				.insert(attachmentStorageDeletion)
				.values({ storageKey: key })
				.onConflictDoNothing()
				.run();
		} catch {
			// If SQLite itself is unavailable, try deleting directly; orphan sweep backs this up.
			await this.storage.delete(key).catch(() => undefined);
			return;
		}
		await deleteQueuedAttachmentFiles(this.db, this.storage);
	}
}

export function createAvatarService(
	db: LedgerDb,
	config: AppConfig,
): AvatarService {
	return new AvatarService(db, createAttachmentStorage(config));
}
