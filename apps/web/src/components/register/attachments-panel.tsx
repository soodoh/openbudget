import {
	Download,
	ExternalLink,
	FileText,
	Image as ImageIcon,
	Loader2,
	Trash2,
	Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { isPreviewableAttachmentType } from "@/lib/contracts/common";
import type { AttachmentSummary } from "@/lib/contracts/ledger";
import { readErrorMessage } from "@/lib/hooks/read-error-message";
import {
	attachmentFileUrl,
	useAttachments,
	useDeleteAttachment,
	useUploadAttachment,
} from "@/lib/hooks/use-attachments";
import { cn } from "@/lib/utils";
import { formatFileSize } from "./attachment-size";

/** Matches the API's accepted types; lets mobile browsers offer the camera. */
export const ATTACHMENT_ACCEPT = "image/*,application/pdf";

/** How long an opened PDF's object URL lives before it is released. */
const OPENED_FILE_LIFETIME_MS = 60_000;

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "Something went wrong.";
}

/**
 * One transaction's Attachments: list, upload (Owner/Editor) and delete
 * (Owner/Editor). Everyone with access can preview and download. Errors from
 * the API show inline.
 */
export function AttachmentsPanel({
	budgetId,
	transactionId,
	readOnly,
}: {
	budgetId: string;
	transactionId: string;
	/** Viewers can preview and download, but not upload or delete. */
	readOnly: boolean;
}) {
	const canEdit = !readOnly;
	const {
		data: attachments,
		isLoading,
		error,
	} = useAttachments(budgetId, transactionId);
	const upload = useUploadAttachment(budgetId, transactionId);
	const remove = useDeleteAttachment(budgetId, transactionId);
	const inputRef = useRef<HTMLInputElement>(null);
	const [dragging, setDragging] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [errors, setErrors] = useState<string[]>([]);
	const [previewing, setPreviewing] = useState<AttachmentSummary | null>(null);
	const [toDelete, setToDelete] = useState<AttachmentSummary | null>(null);

	async function uploadFiles(files: File[]) {
		if (!canEdit || uploading || files.length === 0) return;
		setErrors([]);
		setUploading(true);
		const failures: string[] = [];
		for (const file of files) {
			try {
				await upload.mutateAsync(file);
			} catch (failure) {
				failures.push(`${file.name}: ${errorMessage(failure)}`);
			}
		}
		setUploading(false);
		setErrors(failures);
	}

	async function openFile(attachment: AttachmentSummary) {
		setErrors([]);
		// Opened before the download so the click still counts as a user gesture;
		// browsers (Safari especially) block a tab opened after an await.
		const tab = window.open("", "_blank");
		if (!tab) {
			setErrors([
				`${attachment.filename}: your browser blocked the new tab. Use Download instead.`,
			]);
			return;
		}
		try {
			const response = await fetch(attachmentFileUrl(budgetId, attachment.id));
			if (!response.ok) {
				const reason = await readErrorMessage(
					response,
					`could not open the file (${response.status}).`,
				);
				throw new Error(`${attachment.filename}: ${reason}`);
			}
			const blob = await response.blob();
			const url = URL.createObjectURL(
				new Blob([blob], { type: attachment.mimeType }),
			);
			tab.location.href = url;
			setTimeout(() => URL.revokeObjectURL(url), OPENED_FILE_LIFETIME_MS);
		} catch (failure) {
			tab.close();
			setErrors([errorMessage(failure)]);
		}
	}

	async function confirmDelete(attachment: AttachmentSummary) {
		setErrors([]);
		try {
			await remove.mutateAsync(attachment.id);
			setToDelete(null);
		} catch (failure) {
			setToDelete(null);
			setErrors([`${attachment.filename}: ${errorMessage(failure)}`]);
		}
	}

	return (
		<div className="flex flex-col gap-4" data-testid="attachments-panel">
			{canEdit && (
				// biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the file input and button are the keyboard path
				<div
					data-testid="attachments-dropzone"
					onDragOver={(event) => {
						event.preventDefault();
						setDragging(true);
					}}
					onDragLeave={() => setDragging(false)}
					onDrop={(event) => {
						event.preventDefault();
						setDragging(false);
						void uploadFiles([...event.dataTransfer.files]);
					}}
					className={cn(
						"flex flex-col items-center gap-2 rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground",
						dragging && "border-primary bg-primary/5",
					)}
				>
					<Upload className="size-5" aria-hidden="true" />
					<p>Drag and drop images or PDFs here, or</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={uploading}
						onClick={() => inputRef.current?.click()}
					>
						{uploading ? (
							<Loader2 className="animate-spin" aria-hidden="true" />
						) : null}
						{uploading ? "Uploading…" : "Choose files"}
					</Button>
					<input
						ref={inputRef}
						type="file"
						multiple
						accept={ATTACHMENT_ACCEPT}
						aria-label="Choose files to attach"
						className="sr-only"
						tabIndex={-1}
						onChange={(event) => {
							const files = [...(event.target.files ?? [])];
							event.target.value = "";
							void uploadFiles(files);
						}}
					/>
				</div>
			)}

			{errors.length > 0 && (
				<Alert variant="destructive" data-testid="attachments-errors">
					<AlertDescription>
						<ul className="space-y-1">
							{errors.map((message, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: messages can repeat; the list is replaced whole
								<li key={`${index}:${message}`}>{message}</li>
							))}
						</ul>
					</AlertDescription>
				</Alert>
			)}

			{isLoading ? (
				<div className="space-y-2">
					<Skeleton className="h-12 w-full" />
					<Skeleton className="h-12 w-full" />
				</div>
			) : error ? (
				<Alert variant="destructive">
					<AlertDescription>
						Could not load attachments: {errorMessage(error)}
					</AlertDescription>
				</Alert>
			) : attachments && attachments.length > 0 ? (
				<ul className="flex flex-col gap-2">
					{attachments.map((attachment) => {
						const Icon = attachment.mimeType.startsWith("image/")
							? ImageIcon
							: FileText;
						return (
							<li
								key={attachment.id}
								data-testid={`attachment-${attachment.id}`}
								className="flex items-center gap-2 rounded-lg border p-2"
							>
								<Icon
									className="size-5 shrink-0 text-muted-foreground"
									aria-hidden="true"
								/>
								<div className="min-w-0 flex-1">
									<p className="truncate font-medium">{attachment.filename}</p>
									<p className="text-xs text-muted-foreground">
										{formatFileSize(attachment.sizeBytes)}
									</p>
								</div>
								{isPreviewableAttachmentType(attachment.mimeType) ? (
									<Button
										type="button"
										variant="outline"
										size="xs"
										aria-label={`Preview ${attachment.filename}`}
										onClick={() => setPreviewing(attachment)}
									>
										Preview
									</Button>
								) : (
									<Button
										type="button"
										variant="outline"
										size="xs"
										aria-label={`Open ${attachment.filename}`}
										onClick={() => void openFile(attachment)}
									>
										<ExternalLink aria-hidden="true" />
										Open
									</Button>
								)}
								<a
									href={attachmentFileUrl(budgetId, attachment.id)}
									download={attachment.filename}
									aria-label={`Download ${attachment.filename}`}
									className={buttonVariants({
										variant: "ghost",
										size: "icon-xs",
									})}
								>
									<Download aria-hidden="true" />
								</a>
								{canEdit && (
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										aria-label={`Delete ${attachment.filename}`}
										onClick={() => setToDelete(attachment)}
									>
										<Trash2 className="text-destructive" aria-hidden="true" />
									</Button>
								)}
							</li>
						);
					})}
				</ul>
			) : (
				<p className="text-sm text-muted-foreground">No attachments yet.</p>
			)}

			{previewing && (
				<Dialog open onOpenChange={(open) => !open && setPreviewing(null)}>
					<DialogContent className="sm:max-w-3xl">
						<DialogHeader>
							<DialogTitle className="truncate pr-8">
								{previewing.filename}
							</DialogTitle>
							<DialogDescription className="sr-only">
								Image preview
							</DialogDescription>
						</DialogHeader>
						<img
							src={attachmentFileUrl(budgetId, previewing.id)}
							alt={previewing.filename}
							className="max-h-[75vh] w-full rounded-md object-contain"
						/>
					</DialogContent>
				</Dialog>
			)}

			{canEdit && toDelete && (
				<Dialog
					open
					onOpenChange={(open) =>
						!open && !remove.isPending && setToDelete(null)
					}
				>
					<DialogContent showCloseButton={!remove.isPending}>
						<DialogHeader>
							<DialogTitle>Delete {toDelete.filename}?</DialogTitle>
							<DialogDescription>
								This removes the file permanently. This action cannot be undone.
							</DialogDescription>
						</DialogHeader>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								disabled={remove.isPending}
								onClick={() => setToDelete(null)}
							>
								Cancel
							</Button>
							<Button
								type="button"
								variant="destructive"
								disabled={remove.isPending}
								onClick={() => void confirmDelete(toDelete)}
							>
								Delete
							</Button>
						</DialogFooter>
					</DialogContent>
				</Dialog>
			)}
		</div>
	);
}
