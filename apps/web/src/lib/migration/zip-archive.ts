import { inflateRawSync } from "node:zlib";

export const MAX_ZIP_ENTRIES = 256;
export const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
export const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CD_SIGNATURE = 0x02014b50;
const ZIP_LFH_SIGNATURE = 0x04034b50;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;

const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let j = 0; j < 8; j++) {
			c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

export class ZipArchiveError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ZipArchiveError";
	}
}

export interface ExtractedZipEntry {
	name: string;
	bytes: Uint8Array;
}

export function decodeBase64Zip(rawBase64: string): Uint8Array {
	const cleaned = rawBase64.replace(/\s+/g, "");
	if (
		cleaned.length === 0 ||
		cleaned.length % 4 !== 0 ||
		!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)
	) {
		throw new ZipArchiveError(
			"The uploaded file is not a valid base64-encoded ZIP archive.",
		);
	}
	return Uint8Array.from(Buffer.from(cleaned, "base64"));
}

function validateZipEntryPath(name: string): void {
	if (!name || name.includes("\0")) {
		throw new ZipArchiveError(
			"The ZIP archive contains an unsafe or invalid entry path.",
		);
	}
	if (
		name.startsWith("/") ||
		name.startsWith("\\") ||
		/^[a-zA-Z]:/.test(name)
	) {
		throw new ZipArchiveError(
			`The ZIP archive contains an unsafe absolute path ("${name}").`,
		);
	}
	const segments = name.replace(/\\/g, "/").split("/");
	if (segments.some((segment) => segment === "..")) {
		throw new ZipArchiveError(
			`The ZIP archive contains an unsafe path traversal entry ("${name}").`,
		);
	}
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView): number {
	if (bytes.byteLength < 22) {
		throw new ZipArchiveError("The uploaded file is not a valid ZIP archive.");
	}
	const minOffset = Math.max(0, bytes.byteLength - 22 - 65535);
	for (let offset = bytes.byteLength - 22; offset >= minOffset; offset--) {
		if (view.getUint32(offset, true) !== ZIP_EOCD_SIGNATURE) continue;
		const commentLength = view.getUint16(offset + 20, true);
		if (offset + 22 + commentLength === bytes.byteLength) {
			return offset;
		}
	}
	throw new ZipArchiveError(
		"The uploaded file is not a valid ZIP archive (missing End of Central Directory).",
	);
}

/**
 * Safely extracts file entries from a PKZIP archive in memory. Supports STORE
 * (method 0) and DEFLATE (method 8) via `node:zlib` with strict bounds,
 * zip-slip rejection, CRC-32 verification, and bounded decompressed output size.
 */
export function extractZipEntries(bytes: Uint8Array): ExtractedZipEntry[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const eocdOffset = findEndOfCentralDirectory(bytes, view);

	const diskNumber = view.getUint16(eocdOffset + 4, true);
	const cdStartDisk = view.getUint16(eocdOffset + 6, true);
	const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
	const totalEntries = view.getUint16(eocdOffset + 10, true);
	const cdSize = view.getUint32(eocdOffset + 12, true);
	const cdOffset = view.getUint32(eocdOffset + 16, true);

	if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
		throw new ZipArchiveError("Multi-disk ZIP archives are not supported.");
	}
	if (
		totalEntries === 0xffff ||
		cdSize === 0xffffffff ||
		cdOffset === 0xffffffff
	) {
		throw new ZipArchiveError("ZIP64 archives are not supported.");
	}
	if (totalEntries > MAX_ZIP_ENTRIES) {
		throw new ZipArchiveError(
			`The ZIP archive contains too many entries (maximum ${MAX_ZIP_ENTRIES}).`,
		);
	}
	if (cdOffset + cdSize > eocdOffset) {
		throw new ZipArchiveError(
			"The ZIP archive is corrupted (central directory exceeds archive bounds).",
		);
	}

	const nameDecoder = new TextDecoder("utf-8", { fatal: false });
	const entries: ExtractedZipEntry[] = [];
	let cursor = cdOffset;
	let declaredTotalUncompressed = 0;
	let actualTotalUncompressed = 0;

	for (let i = 0; i < totalEntries; i++) {
		if (cursor + 46 > cdOffset + cdSize) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (truncated central directory header).",
			);
		}
		if (view.getUint32(cursor, true) !== ZIP_CD_SIGNATURE) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (invalid central directory signature).",
			);
		}

		const flags = view.getUint16(cursor + 8, true);
		const method = view.getUint16(cursor + 10, true);
		const expectedCrc = view.getUint32(cursor + 16, true);
		const compressedSize = view.getUint32(cursor + 20, true);
		const uncompressedSize = view.getUint32(cursor + 24, true);
		const nameLength = view.getUint16(cursor + 28, true);
		const extraLength = view.getUint16(cursor + 30, true);
		const commentLength = view.getUint16(cursor + 32, true);
		const localHeaderOffset = view.getUint32(cursor + 42, true);

		const headerEnd = cursor + 46 + nameLength + extraLength + commentLength;
		if (headerEnd > cdOffset + cdSize) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (central directory entry exceeds bounds).",
			);
		}

		const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
		const name = nameDecoder.decode(nameBytes);
		validateZipEntryPath(name);
		cursor = headerEnd;

		if ((flags & 0x01) !== 0) {
			throw new ZipArchiveError(
				"Encrypted or password-protected ZIP archives are not supported.",
			);
		}

		const isDirectory = name.endsWith("/") || name.endsWith("\\");
		if (isDirectory) {
			if (uncompressedSize > 0) {
				throw new ZipArchiveError(
					`The ZIP archive is corrupted (directory entry "${name}" declares non-empty data).`,
				);
			}
			continue;
		}

		if (uncompressedSize > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
			throw new ZipArchiveError(
				`ZIP entry "${name}" exceeds the maximum decompressed size limit.`,
			);
		}
		declaredTotalUncompressed += uncompressedSize;
		if (declaredTotalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
			throw new ZipArchiveError(
				"The ZIP archive exceeds the maximum total decompressed size limit.",
			);
		}

		if (localHeaderOffset + 30 > cdOffset) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (local file header exceeds bounds).",
			);
		}
		if (view.getUint32(localHeaderOffset, true) !== ZIP_LFH_SIGNATURE) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (invalid local file header signature).",
			);
		}

		const localNameLen = view.getUint16(localHeaderOffset + 26, true);
		const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
		const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
		const dataEnd = dataStart + compressedSize;
		if (dataStart > cdOffset || dataEnd > cdOffset) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (compressed entry data exceeds bounds).",
			);
		}

		const compressedSlice = bytes.subarray(dataStart, dataEnd);
		const remainingBudget =
			MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES - actualTotalUncompressed;
		const entryCap = Math.min(
			MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES,
			remainingBudget,
		);

		let content: Uint8Array;
		if (method === ZIP_METHOD_STORE) {
			if (compressedSize !== uncompressedSize) {
				throw new ZipArchiveError(
					`The ZIP archive is corrupted (size mismatch on stored entry "${name}").`,
				);
			}
			if (compressedSlice.byteLength > entryCap) {
				throw new ZipArchiveError(
					"The ZIP archive exceeds the maximum total decompressed size limit.",
				);
			}
			content = compressedSlice;
		} else if (method === ZIP_METHOD_DEFLATE) {
			try {
				// `node:zlib` requires `maxOutputLength >= 1`; use `Math.max(1, entryCap)`
				// so a 0-byte deflated entry at the exact budget boundary succeeds, then
				// enforce `content.byteLength <= entryCap` immediately below.
				const inflated = inflateRawSync(compressedSlice, {
					maxOutputLength: Math.max(1, entryCap),
				});
				content = new Uint8Array(
					inflated.buffer,
					inflated.byteOffset,
					inflated.byteLength,
				);
			} catch (error) {
				const code =
					error && typeof error === "object" && "code" in error
						? String((error as { code?: unknown }).code)
						: "";
				if (code === "ERR_BUFFER_TOO_LARGE") {
					throw new ZipArchiveError(
						"The ZIP archive exceeds the maximum decompressed size limit.",
					);
				}
				throw new ZipArchiveError(
					`Could not decompress ZIP entry "${name}". The archive may be corrupted.`,
				);
			}
			if (content.byteLength > entryCap) {
				throw new ZipArchiveError(
					"The ZIP archive exceeds the maximum decompressed size limit.",
				);
			}
			if (content.byteLength !== uncompressedSize) {
				throw new ZipArchiveError(
					`The ZIP archive is corrupted (decompressed size mismatch on "${name}").`,
				);
			}
		} else {
			throw new ZipArchiveError(
				`Unsupported ZIP compression method (${method}) on entry "${name}".`,
			);
		}

		actualTotalUncompressed += content.byteLength;
		if (actualTotalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
			throw new ZipArchiveError(
				"The ZIP archive exceeds the maximum total decompressed size limit.",
			);
		}

		if (computeCrc32(content) !== expectedCrc) {
			throw new ZipArchiveError(
				`The ZIP archive is corrupted (CRC-32 checksum mismatch on "${name}").`,
			);
		}

		entries.push({ name, bytes: content });
	}

	return entries;
}
