import {
	ATTACHMENT_MIME_TYPE_LABELS,
	ATTACHMENT_MIME_TYPES,
} from "@/lib/contracts/common";
import { ServiceError } from "@/lib/services/payee-service";

/** `10485760` → `10 MiB`, `1024` → `1 KiB`, otherwise bytes. */
export function formatBytes(bytes: number): string {
	const mib = 1024 * 1024;
	if (bytes % mib === 0) return `${bytes / mib} MiB`;
	if (bytes % 1024 === 0) return `${bytes / 1024} KiB`;
	return `${bytes} bytes`;
}

/** The one 413 for a file over the size limit, however it was caught. */
export function attachmentTooLarge(maxBytes: number): ServiceError {
	return new ServiceError(
		413,
		`Attachments can be at most ${formatBytes(maxBytes)}.`,
		{ maxBytes },
	);
}

const ACCEPTED_TYPES = ATTACHMENT_MIME_TYPES.map(
	(type) => ATTACHMENT_MIME_TYPE_LABELS[type],
);

export function unsupportedAttachmentType(): ServiceError {
	return new ServiceError(
		415,
		`Unsupported file type: upload a ${ACCEPTED_TYPES.slice(0, -1).join(", ")} or ${ACCEPTED_TYPES.at(-1)} file.`,
	);
}
