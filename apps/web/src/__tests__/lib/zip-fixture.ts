import { deflateRawSync } from "node:zlib";
import { computeCrc32 } from "@/lib/migration/zip-archive";

export interface ZipEntrySpec {
	name: string;
	content: string | Uint8Array;
	method?: "store" | "deflate";
	flags?: number;
	overrideUncompressedSize?: number;
	overrideCrc32?: number;
}

/** Builds a real standard PKZIP archive in memory for Migration Import fixture tests. */
export function buildZipArchive(entries: ZipEntrySpec[]): Buffer {
	const localChunks: Buffer[] = [];
	const centralChunks: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBytes = Buffer.from(entry.name, "utf8");
		const rawBytes =
			typeof entry.content === "string"
				? Buffer.from(entry.content, "utf8")
				: Buffer.from(entry.content);
		const method = entry.method ?? "deflate";
		const compressionMethod = method === "store" ? 0 : 8;
		const compressedBytes =
			method === "store" ? rawBytes : deflateRawSync(rawBytes);
		const flags = entry.flags ?? 0x0800; // UTF-8 filename flag
		const entryCrc = entry.overrideCrc32 ?? computeCrc32(rawBytes);
		const uncompressedSize =
			entry.overrideUncompressedSize ?? rawBytes.byteLength;

		// Local File Header (30 bytes + name)
		const localHeader = Buffer.alloc(30);
		localHeader.writeUInt32LE(0x04034b50, 0);
		localHeader.writeUInt16LE(20, 4);
		localHeader.writeUInt16LE(flags, 6);
		localHeader.writeUInt16LE(compressionMethod, 8);
		localHeader.writeUInt16LE(0, 10);
		localHeader.writeUInt16LE(0, 12);
		localHeader.writeUInt32LE(entryCrc, 14);
		localHeader.writeUInt32LE(compressedBytes.byteLength, 18);
		localHeader.writeUInt32LE(uncompressedSize, 22);
		localHeader.writeUInt16LE(nameBytes.byteLength, 26);
		localHeader.writeUInt16LE(0, 28);

		localChunks.push(localHeader, nameBytes, compressedBytes);

		// Central Directory Header (46 bytes + name)
		const centralHeader = Buffer.alloc(46);
		centralHeader.writeUInt32LE(0x02014b50, 0);
		centralHeader.writeUInt16LE(20, 4);
		centralHeader.writeUInt16LE(20, 6);
		centralHeader.writeUInt16LE(flags, 8);
		centralHeader.writeUInt16LE(compressionMethod, 10);
		centralHeader.writeUInt16LE(0, 12);
		centralHeader.writeUInt16LE(0, 14);
		centralHeader.writeUInt32LE(entryCrc, 16);
		centralHeader.writeUInt32LE(compressedBytes.byteLength, 20);
		centralHeader.writeUInt32LE(uncompressedSize, 24);
		centralHeader.writeUInt16LE(nameBytes.byteLength, 28);
		centralHeader.writeUInt16LE(0, 30);
		centralHeader.writeUInt16LE(0, 32);
		centralHeader.writeUInt16LE(0, 34);
		centralHeader.writeUInt16LE(0, 36);
		centralHeader.writeUInt32LE(0, 38);
		centralHeader.writeUInt32LE(offset, 42);

		centralChunks.push(centralHeader, nameBytes);
		offset +=
			localHeader.byteLength +
			nameBytes.byteLength +
			compressedBytes.byteLength;
	}

	const centralDir = Buffer.concat(centralChunks);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(centralDir.byteLength, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);

	return Buffer.concat([...localChunks, centralDir, eocd]);
}
