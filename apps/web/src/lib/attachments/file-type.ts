import type { AttachmentMimeType } from "@/lib/contracts/common";

/** Brands an ISO BMFF `ftyp` box carries for HEIC/HEIF images coded with HEVC. */
const HEIC_BRANDS = new Set([
	"heic",
	"heix",
	"heim",
	"heis",
	"hevc",
	"hevx",
	"hevm",
	"hevs",
]);
/** Generic HEIF brands: HEIC only when a HEVC brand is also listed. */
const GENERIC_HEIF_BRANDS = new Set(["mif1", "msf1"]);

function startsWith(bytes: Uint8Array, signature: readonly number[], at = 0) {
	if (bytes.length < at + signature.length) return false;
	return signature.every((byte, index) => bytes[at + index] === byte);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
	return String.fromCharCode(...bytes.subarray(start, end));
}

function isHeic(bytes: Uint8Array): boolean {
	if (bytes.length < 16 || ascii(bytes, 4, 8) !== "ftyp") return false;
	const boxSize =
		((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
	const major = ascii(bytes, 8, 12);
	if (HEIC_BRANDS.has(major)) return true;
	if (!GENERIC_HEIF_BRANDS.has(major)) return false;
	const end = Math.min(boxSize, bytes.length);
	for (let offset = 16; offset + 4 <= end; offset += 4) {
		if (HEIC_BRANDS.has(ascii(bytes, offset, offset + 4))) return true;
	}
	return false;
}

/**
 * The Attachment type a file's leading bytes prove, or null when they match
 * none of the allowed types. Never trusts a filename or declared type.
 */
export function detectAttachmentType(
	bytes: Uint8Array,
): AttachmentMimeType | null {
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
		return "image/png";
	}
	if (
		bytes.length >= 12 &&
		ascii(bytes, 0, 4) === "RIFF" &&
		ascii(bytes, 8, 12) === "WEBP"
	) {
		return "image/webp";
	}
	if (isHeic(bytes)) return "image/heic";
	if (bytes.length >= 5 && ascii(bytes, 0, 5) === "%PDF-") {
		return "application/pdf";
	}
	return null;
}
