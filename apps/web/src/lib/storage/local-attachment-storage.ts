import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import {
	type FileHandle,
	mkdir,
	open,
	readdir,
	rename,
	rm,
	stat,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type {
	AttachmentStorage,
	StorageBody,
	StoredKey,
	StoredObject,
} from "./attachment-storage";
import {
	InvalidStorageKeyError,
	isStorageKey,
	parseStorageKey,
} from "./storage-key";

/** The hidden name `put` writes to before renaming the file into place. */
const TEMP_FILE = /^\.[0-9a-f-]{36}\.tmp$/;

/**
 * A temporary file this old belongs to a write that died before its `catch`
 * could clean up (a crash or kill), so `listKeys` removes it.
 */
export const STALE_TEMP_FILE_MS = 60 * 60 * 1000;

function isMissing(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException | null)?.code;
	return code === "ENOENT" || code === "ENOTDIR";
}

async function writeAll(handle: FileHandle, chunk: Uint8Array) {
	let offset = 0;
	while (offset < chunk.length) {
		const { bytesWritten } = await handle.write(
			chunk,
			offset,
			chunk.length - offset,
		);
		offset += bytesWritten;
	}
}

async function writeBody(handle: FileHandle, body: StorageBody) {
	if (body instanceof Uint8Array) {
		await writeAll(handle, body);
		return;
	}
	const reader = body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			await writeAll(handle, value);
		}
	} finally {
		reader.releaseLock();
	}
}

async function removeIfStale(path: string, staleBefore: number) {
	try {
		if ((await stat(path)).mtimeMs < staleBefore)
			await rm(path, { force: true });
	} catch (error) {
		if (!isMissing(error)) throw error;
	}
}

/**
 * The default driver: one file per key under `root`, written to a hidden
 * temporary file beside it and renamed into place.
 */
export class LocalAttachmentStorage implements AttachmentStorage {
	private readonly root: string;

	constructor(root: string) {
		this.root = resolve(root);
	}

	private pathFor(key: string): string {
		const path = resolve(this.root, ...parseStorageKey(key));
		if (!path.startsWith(`${this.root}${sep}`)) {
			throw new InvalidStorageKeyError(key);
		}
		return path;
	}

	async put(key: string, body: StorageBody, _contentType: string) {
		const path = this.pathFor(key);
		await mkdir(dirname(path), { recursive: true });
		// Hidden names are never listed, and the rename stays on one filesystem.
		const tempPath = join(dirname(path), `.${randomUUID()}.tmp`);
		try {
			const handle = await open(tempPath, "wx", 0o600);
			try {
				await writeBody(handle, body);
				await handle.sync();
			} finally {
				await handle.close();
			}
			await rename(tempPath, path);
		} catch (error) {
			await rm(tempPath, { force: true });
			throw error;
		}
	}

	async get(key: string): Promise<StoredObject | null> {
		const path = this.pathFor(key);
		try {
			const info = await stat(path);
			if (!info.isFile()) return null;
			return { body: Bun.file(path).stream(), sizeBytes: info.size };
		} catch (error) {
			if (isMissing(error)) return null;
			throw error;
		}
	}

	async delete(key: string) {
		try {
			await rm(this.pathFor(key), { force: true });
		} catch (error) {
			if (!isMissing(error)) throw error;
		}
	}

	/** Also removes temporary files left by writes that never finished. */
	async listKeys(prefix: string): Promise<StoredKey[]> {
		const keys: StoredKey[] = [];
		const staleBefore = Date.now() - STALE_TEMP_FILE_MS;
		const walk = async (dir: string) => {
			let entries: Dirent[];
			try {
				entries = await readdir(dir, { withFileTypes: true });
			} catch (error) {
				if (isMissing(error)) return;
				throw error;
			}
			for (const entry of entries) {
				const path = join(dir, entry.name);
				if (entry.isFile() && TEMP_FILE.test(entry.name)) {
					await removeIfStale(path, staleBefore);
					continue;
				}
				if (entry.name.startsWith(".")) continue;
				if (entry.isDirectory()) {
					await walk(path);
					continue;
				}
				if (!entry.isFile()) continue;
				const key = relative(this.root, path).split(sep).join("/");
				if (!key.startsWith(prefix) || !isStorageKey(key)) continue;
				try {
					keys.push({ key, lastModified: (await stat(path)).mtime });
				} catch (error) {
					if (!isMissing(error)) throw error;
				}
			}
		};
		await walk(this.root);
		return keys.sort((a, b) => a.key.localeCompare(b.key));
	}
}
