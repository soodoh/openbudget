import { ServiceError } from "@/lib/services/payee-service";
import { attachmentTooLarge } from "./limits";

/** Room for multipart boundaries and part headers around the file. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export interface AttachmentUpload {
	/** The name the client sent, before sanitizing. */
	readonly filename: string;
	readonly bytes: Uint8Array;
}

const MULTIPART_FILENAME_ESCAPES: Record<string, string> = {
	"%22": '"',
	"%0D": "\r",
	"%0A": "\n",
};

/**
 * Undoes the only escapes multipart/form-data applies to a filename
 * (WHATWG HTML: `"`, CR and LF), so a quote in a name survives the upload.
 */
function decodeMultipartFilename(name: string): string {
	return name.replace(
		/%(?:22|0D|0A)/gi,
		(sequence) => MULTIPART_FILENAME_ESCAPES[sequence.toUpperCase()],
	);
}

/**
 * Reads `request`'s body stream up to `limit` bytes, cancelling the stream and
 * throwing `onTooLarge()` as soon as either `Content-Length` or the streamed
 * byte count exceeds `limit`.
 */
export async function readBoundedBody(
	request: Request,
	limit: number,
	onTooLarge: () => ServiceError,
): Promise<Uint8Array<ArrayBuffer>> {
	const declared = Number(request.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > limit) throw onTooLarge();
	if (!request.body) return new Uint8Array();
	const chunks: Uint8Array[] = [];
	let total = 0;
	const reader = request.body.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.length;
		if (total > limit) {
			await reader.cancel();
			throw onTooLarge();
		}
		chunks.push(value);
	}
	const body = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.length;
	}
	return body;
}

/**
 * Reads the body, refusing it once it passes `maxBytes` plus room for the
 * multipart framing.
 */
async function readBody(
	request: Request,
	maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	return readBoundedBody(request, maxBytes + MULTIPART_OVERHEAD_BYTES, () =>
		attachmentTooLarge(maxBytes),
	);
}

/**
 * The `file` part of a `multipart/form-data` upload. The body is read with a
 * cap just above `maxBytes`, so an oversized upload is never held whole; the
 * exact per-file limit is the service's to enforce. While parsing, an upload
 * briefly takes about three times its size in memory (the body, the parsed
 * form and the file's bytes).
 */
export async function readAttachmentUpload(
	request: Request,
	maxBytes: number,
): Promise<AttachmentUpload> {
	const contentType = request.headers.get("content-type") ?? "";
	if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
		throw new ServiceError(400, "Upload the file as multipart/form-data.");
	}
	const body = await readBody(request, maxBytes);
	let form: FormData;
	try {
		form = await new Response(body, {
			headers: { "content-type": contentType },
		}).formData();
	} catch {
		throw new ServiceError(400, "The upload is not valid multipart/form-data.");
	}
	const file = form.get("file");
	if (!(file instanceof File)) {
		throw new ServiceError(400, 'Send the file in a form field named "file".');
	}
	return {
		filename: decodeMultipartFilename(file.name),
		bytes: new Uint8Array(await file.arrayBuffer()),
	};
}
