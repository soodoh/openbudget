import { describe, expect, it } from "vitest";
import { detectAttachmentType } from "@/lib/attachments/file-type";

const ascii = (text: string) => new TextEncoder().encode(text);

function bytes(...parts: (number[] | string)[]): Uint8Array {
	const chunks = parts.map((part) =>
		typeof part === "string" ? ascii(part) : Uint8Array.from(part),
	);
	const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.length;
	}
	return out;
}

/** An ISO BMFF `ftyp` box, as HEIC/AVIF/MP4 files start. */
function ftyp(major: string, compatible: string[]): Uint8Array {
	const size = 16 + compatible.length * 4;
	return bytes(
		[0, 0, 0, size],
		"ftyp",
		major,
		[0, 0, 0, 0],
		compatible.join(""),
		[0, 0, 0, 8],
		"meta",
	);
}

// Headers copied from real files of each type.
const SAMPLES = {
	jpeg: bytes(
		[0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10],
		"JFIF",
		[0x00, 0x01, 0x01, 0x00],
	),
	jpegExif: bytes([0xff, 0xd8, 0xff, 0xe1, 0x2f, 0xfe], "Exif", [0, 0]),
	png: bytes(
		[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
		[0, 0, 0, 0x0d],
		"IHDR",
		[0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0],
	),
	webp: bytes("RIFF", [0x24, 0, 0, 0], "WEBPVP8 ", [0x18, 0, 0, 0]),
	heic: ftyp("heic", ["mif1", "heic"]),
	heicMif1: ftyp("mif1", ["mif1", "heic", "miaf"]),
	pdf: ascii("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n"),
};

describe("detectAttachmentType", () => {
	it.each([
		["a JPEG (JFIF)", SAMPLES.jpeg, "image/jpeg"],
		["a JPEG (Exif)", SAMPLES.jpegExif, "image/jpeg"],
		["a PNG", SAMPLES.png, "image/png"],
		["a WebP", SAMPLES.webp, "image/webp"],
		["a HEIC", SAMPLES.heic, "image/heic"],
		[
			"a HEIC with the generic mif1 major brand",
			SAMPLES.heicMif1,
			"image/heic",
		],
		["a PDF", SAMPLES.pdf, "application/pdf"],
	])("accepts %s", (_name, sample, expected) => {
		expect(detectAttachmentType(sample)).toBe(expected);
	});

	it.each([
		["an empty file", new Uint8Array()],
		["HTML", ascii("<!DOCTYPE html><html><script>alert(1)</script>")],
		[
			"SVG markup",
			ascii('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
		],
		[
			"SVG with an XML prolog",
			ascii('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'),
		],
		["a Windows executable", bytes("MZ", [0x90, 0, 3, 0, 0, 0])],
		["an ELF executable", bytes([0x7f], "ELF", [2, 1, 1, 0])],
		[
			"a RIFF file that is not WebP",
			bytes("RIFF", [0x24, 0, 0, 0], "WAVEfmt "),
		],
		["an AVIF image", ftyp("avif", ["avif", "mif1", "miaf"])],
		["an MP4 video", ftyp("isom", ["isom", "iso2", "mp41"])],
		["a truncated PNG signature", bytes([0x89, 0x50, 0x4e, 0x47])],
		["plain text that mentions %PDF later", ascii("hello %PDF-1.7")],
	])("rejects %s", (_name, sample) => {
		expect(detectAttachmentType(sample)).toBeNull();
	});
});
