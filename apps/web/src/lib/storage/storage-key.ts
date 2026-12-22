/** One key segment: an ID, never anything a user typed. */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export class InvalidStorageKeyError extends Error {
	constructor(key: string) {
		super(`Invalid storage key: ${JSON.stringify(key)}`);
		this.name = "InvalidStorageKeyError";
	}
}

/**
 * Splits a storage key into its segments, refusing anything that is not
 * `/`-separated ID segments, so no key can name a path outside the store.
 */
export function parseStorageKey(key: string): string[] {
	if (!isStorageKey(key)) throw new InvalidStorageKeyError(key);
	return key.split("/");
}

export function isStorageKey(key: string): boolean {
	return key.split("/").every((segment) => SEGMENT.test(segment));
}

/** Whether a listing entry belongs in `listKeys(prefix)`: under the prefix and a key the app wrote. */
export function isListedKey(key: string, prefix: string): boolean {
	return key.startsWith(prefix) && isStorageKey(key);
}

/** Orders listing entries by key, the order every driver's `listKeys` returns. */
export function sortByKey<T extends { readonly key: string }>(
	entries: T[],
): T[] {
	return entries.sort((a, b) => a.key.localeCompare(b.key));
}

export const AVATAR_STORAGE_PREFIX = "avatars/";

/** Whether a storage key belongs to the Member Avatars namespace (`avatars/<userId>/<imageId>`). */
export function isAvatarStorageKey(key: string): boolean {
	return key.startsWith(AVATAR_STORAGE_PREFIX);
}

/** Where a member's uploaded avatar lives: `avatars/<userId>/<imageId>`. */
export function avatarStorageKey(userId: string, imageId: string): string {
	const key = `${AVATAR_STORAGE_PREFIX}${userId}/${imageId}`;
	parseStorageKey(key);
	return key;
}

/** Where an Attachment's file lives: `<budgetId>/<attachmentId>`. */
export function attachmentStorageKey(
	budgetId: string,
	attachmentId: string,
): string {
	const key = `${budgetId}/${attachmentId}`;
	if (isAvatarStorageKey(key)) throw new InvalidStorageKeyError(key);
	parseStorageKey(key);
	return key;
}
