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
	const segments = key.split("/");
	if (!segments.every((segment) => SEGMENT.test(segment))) {
		throw new InvalidStorageKeyError(key);
	}
	return segments;
}

export function isStorageKey(key: string): boolean {
	return key.split("/").every((segment) => SEGMENT.test(segment));
}

/** Where an Attachment's file lives: `<budgetId>/<attachmentId>`. */
export function attachmentStorageKey(
	budgetId: string,
	attachmentId: string,
): string {
	const key = `${budgetId}/${attachmentId}`;
	parseStorageKey(key);
	return key;
}
