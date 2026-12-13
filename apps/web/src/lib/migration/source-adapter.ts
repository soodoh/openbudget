import type {
	MigrationSourceId,
	MigrationWarning,
} from "@/lib/contracts/migration";
import type { NormalizedBudgetImport } from "./normalized-import";

/**
 * What an adapter returns: the IR plus warnings, or the reasons the file
 * can't be imported at all. Errors block the commit and show in the preview.
 */
export type MigrationParseResult =
	| {
			ok: true;
			data: NormalizedBudgetImport;
			warnings: MigrationWarning[];
			/** How the file was read when it isn't in the source's current format, else null. */
			sourceFormat: string | null;
	  }
	| { ok: false; errors: string[] };

/**
 * The **Migration Import** source seam: turns one uploaded source file into
 * the normalized IR. An adapter is pure. It never reads or writes the
 * database, so the preview and the commit can both run it. Register it in
 * `sources/index.ts` and mark its card `available` in `MIGRATION_SOURCES`;
 * the preview, validation and commit then work for it unchanged.
 */
export interface MigrationSourceAdapter {
	id: MigrationSourceId;
	parse(contents: string): MigrationParseResult;
}
