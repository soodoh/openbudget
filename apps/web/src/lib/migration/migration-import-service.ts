import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type { z } from "zod";
import type * as schema from "@/db/schema";
import {
	MAX_MIGRATION_IMPORT_BYTES,
	MIGRATION_SOURCES,
	type MigrationCommitInput,
	type MigrationCommitResult,
	type MigrationPreview,
	type MigrationPreviewInput,
} from "@/lib/contracts/migration";
import {
	ImportServiceError,
	readBoundedJsonObject,
} from "@/lib/services/import-service";
import { commitNormalizedImport } from "./commit";
import { buildMigrationPreview, type StagedMigrationImport } from "./preview";
import type { MigrationParseResult } from "./source-adapter";
import { MIGRATION_SOURCE_ADAPTERS } from "./sources";
import { validateNormalizedImport } from "./validate";

type Db = BunSQLiteDatabase<typeof schema>;

export class MigrationImportError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 422,
	) {
		super(message);
		this.name = "MigrationImportError";
	}
}

function parseWithAdapter(
	input: MigrationPreviewInput,
): MigrationParseResult | null {
	switch (input.source) {
		case "openbudget_json":
			return MIGRATION_SOURCE_ADAPTERS.openbudget_json?.parse(input) ?? null;
		case "monarch":
			return MIGRATION_SOURCE_ADAPTERS.monarch?.parse(input) ?? null;
		case "ynab":
			return MIGRATION_SOURCE_ADAPTERS.ynab?.parse(input) ?? null;
	}
}

/**
 * Parse & Stage: run the source's adapter, then the shared validation. The
 * preview and the commit both start here, so the commit never accepts an
 * import the preview blocked.
 */
export function stageMigrationImport(
	input: MigrationPreviewInput,
): StagedMigrationImport {
	const parsed = parseWithAdapter(input);
	if (!parsed) {
		const label =
			MIGRATION_SOURCES.find(({ id }) => id === input.source)?.label ??
			input.source;
		return {
			source: input.source,
			data: null,
			warnings: [],
			sourceFormat: null,
			memberAttribution: [],
			transferPairing: null,
			errors: [`${label} imports are coming soon.`],
		};
	}
	if (!parsed.ok)
		return {
			source: input.source,
			data: null,
			warnings: [],
			sourceFormat: null,
			memberAttribution: [],
			transferPairing: null,
			errors: parsed.errors,
		};
	return {
		source: input.source,
		data: parsed.data,
		warnings: parsed.warnings,
		sourceFormat: parsed.sourceFormat,
		memberAttribution: parsed.memberAttribution ?? [],
		transferPairing: parsed.transferPairing ?? null,
		errors: validateNormalizedImport(parsed.data),
	};
}

/**
 * **Migration Import**: any signed-in user can preview a source file and
 * restore it into a new **Budget** they alone own.
 */
export class MigrationImportService {
	constructor(private readonly db: Db) {}

	/** Writes nothing. */
	preview(input: MigrationPreviewInput): MigrationPreview {
		return buildMigrationPreview(stageMigrationImport(input));
	}

	commit(userId: string, input: MigrationCommitInput): MigrationCommitResult {
		const staged = stageMigrationImport(input);
		if (!staged.data || staged.errors.length > 0)
			throw new MigrationImportError(
				staged.errors[0] ?? "This file can't be imported.",
				422,
			);
		return commitNormalizedImport(this.db, userId, staged.data, {
			name: input.name.trim(),
		});
	}
}

/**
 * Reads a Migration Import request body (bounded, since it carries the whole
 * source file), validates it with `schema`, and maps import errors to JSON
 * responses. Routes stay transport-only.
 */
export async function migrationImportResponse<T>(
	request: Request,
	schema: z.ZodType<T>,
	run: (input: T) => Response,
): Promise<Response> {
	try {
		const body = await readBoundedJsonObject(
			request,
			MAX_MIGRATION_IMPORT_BYTES,
		);
		const input = schema.safeParse(body);
		if (!input.success)
			return Response.json(
				{ error: "Choose a source, a file and a Budget name" },
				{ status: 400 },
			);
		return run(input.data);
	} catch (error) {
		if (
			error instanceof ImportServiceError ||
			error instanceof MigrationImportError
		)
			return Response.json({ error: error.message }, { status: error.status });
		throw error;
	}
}
