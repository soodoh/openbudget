import type { AttachmentSummary } from "@/lib/contracts/ledger";
import type { StoredObject } from "@/lib/storage/attachment-storage";
import { attachmentContentDisposition } from "./filename";

/**
 * Sends an Attachment as a private download: its stored type, never sniffed,
 * never cached, and sandboxed if a browser renders it anyway.
 */
export function attachmentDownloadResponse(
	attachment: AttachmentSummary,
	file: StoredObject,
): Response {
	return new Response(file.body, {
		headers: {
			"Content-Type": attachment.mimeType,
			"Content-Length": String(file.sizeBytes),
			"Content-Disposition": attachmentContentDisposition(attachment.filename),
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "private, no-store",
			"Content-Security-Policy": "default-src 'none'; sandbox",
		},
	});
}
