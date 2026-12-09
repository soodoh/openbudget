const MAX_FILENAME_LENGTH = 255;

/** C0/C1 controls and the bidi controls that can disguise an extension. */
function isUnsafeChar(char: string): boolean {
	const code = char.codePointAt(0) ?? 0;
	return (
		code <= 0x1f ||
		(code >= 0x7f && code <= 0x9f) ||
		code === 0x200e ||
		code === 0x200f ||
		(code >= 0x202a && code <= 0x202e) ||
		(code >= 0x2066 && code <= 0x2069)
	);
}

/**
 * The name an Attachment is stored under: the last path segment of what the
 * client sent, without control characters, at most 255 characters.
 */
export function sanitizeAttachmentFilename(name: string): string {
	const base = name.split(/[\\/]/).at(-1) ?? "";
	const cleaned = [...base.normalize("NFC")]
		.filter((char) => !isUnsafeChar(char))
		.join("")
		.trim();
	return [...cleaned].slice(0, MAX_FILENAME_LENGTH).join("") || "attachment";
}

/**
 * A `Content-Disposition` that downloads the file under its stored name: an
 * ASCII fallback for old clients, and the exact name as RFC 5987 UTF-8.
 */
export function attachmentContentDisposition(filename: string): string {
	const fallback = filename.replace(/[^\x20-\x7e]|["\\%]/g, "_");
	const encoded = encodeURIComponent(filename).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
	);
	return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
