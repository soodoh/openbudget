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
	type MigrationSourceId,
} from "@/lib/contracts/migration";
import {
	ImportServiceError,
	readBoundedJsonObject,
} from "@/lib/services/import-service";
import { commitNormalizedImport } from "./commit";
import { buildMigrationPreview, type StagedMigrationImport } from "./preview";
import {
	MigrationImportError,
	type MigrationImportErrorStatus,
	type MigrationParseResult,
	type MigrationSourceAdapter,
} from "./source-adapter";
import { MIGRATION_SOURCE_ADAPTERS } from "./sources";
import { validateNormalizedImport } from "./validate";

export { MigrationImportError, type MigrationImportErrorStatus };

type Db = BunSQLiteDatabase<typeof schema>;

async function runSourceAdapter<S extends MigrationSourceId>(
	adapter: MigrationSourceAdapter<S>,
	input: Extract<MigrationPreviewInput, { source: S }>,
): Promise<MigrationParseResult> {
	return adapter.load(input);
}

/**
 * Parse & Stage: run the source's adapter, then the shared validation. The
 * preview and the commit both start here, so the commit never accepts an
 * import the preview blocked.
 */
export async function stageMigrationImport(
	input: MigrationPreviewInput,
): Promise<StagedMigrationImport> {
	const adapter = MIGRATION_SOURCE_ADAPTERS[input.source] as
		| MigrationSourceAdapter<typeof input.source>
		| undefined;
	if (!adapter) {
		const label =
			MIGRATION_SOURCES.find(({ id }) => id === input.source)?.label ??
			input.source;
		return {
			source: input.source,
			data: null,
			warnings: [],
			sourceFormat: null,
			errors: [`${label} imports are coming soon.`],
		};
	}
	const parsed = await runSourceAdapter(adapter, input);
	if (!parsed.ok)
		return {
			source: input.source,
			data: null,
			warnings: [],
			sourceFormat: null,
			errors: parsed.errors,
		};
	return {
		source: input.source,
		data: parsed.data,
		warnings: parsed.warnings,
		sourceFormat: parsed.sourceFormat,
		previewMetadata: parsed.previewMetadata,
		errors: validateNormalizedImport(parsed.data),
	};
}

/**
 * **Migration Import**: any signed-in user can preview a source payload and
 * import it into a new **Budget** they alone own.
 */
export class MigrationImportService {
	constructor(private readonly db: Db) {}

	/** Writes nothing. */
	async preview(input: MigrationPreviewInput): Promise<MigrationPreview> {
		return buildMigrationPreview(await stageMigrationImport(input));
	}

	async commit(
		userId: string,
		input: MigrationCommitInput,
	): Promise<MigrationCommitResult> {
		const staged = await stageMigrationImport(input);
		if (!staged.data || staged.errors.length > 0)
			throw new MigrationImportError(
				staged.errors[0] ?? "This import can't be committed.",
				422,
			);
		return commitNormalizedImport(this.db, userId, staged.data, {
			name: input.name.trim(),
		});
	}
}

/**
 * Reads a Migration Import request body (bounded, since it can carry a full
 * source file), validates it with `schema`, and maps import errors to JSON
 * responses. Routes stay transport-only.
 */
export async function migrationImportResponse<T>(
	request: Request,
	schema: z.ZodType<T>,
	run: (input: T) => Response | Promise<Response>,
	options?: { maxBytes?: number; invalidMessage?: string },
): Promise<Response> {
	try {
		const body = await readBoundedJsonObject(
			request,
			options?.maxBytes ?? MAX_MIGRATION_IMPORT_BYTES,
		);
		const input = schema.safeParse(body);
		if (!input.success)
			return Response.json(
				{
					error:
						options?.invalidMessage ??
						"Provide a valid import source, payload, and Budget name.",
				},
				{ status: 400 },
			);
		return await run(input.data);
	} catch (error) {
		if (
			error instanceof ImportServiceError ||
			error instanceof MigrationImportError
		)
			return Response.json({ error: error.message }, { status: error.status });
		throw error;
	}
}
