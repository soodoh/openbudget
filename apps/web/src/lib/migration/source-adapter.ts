import type {
	MigrationFlagTagMapping,
	MigrationPreviewInput,
	MigrationPreviewMemberAttribution,
	MigrationPreviewOpeningAnchor,
	MigrationPreviewTransferPairing,
	MigrationSourceId,
	MigrationWarning,
} from "@/lib/contracts/migration";
import type { NormalizedBudgetImport } from "./normalized-import";

export type MigrationImportErrorStatus =
	400 | 401 | 403 | 404 | 422 | 429 | 502 | 504;

export class MigrationImportError extends Error {
	constructor(
		message: string,
		readonly status: MigrationImportErrorStatus,
	) {
		super(message);
		this.name = "MigrationImportError";
	}
}

export interface MigrationAccountPreviewMetadata {
	sourceAccountType: string | null;
	canOverrideAsCreditCard: boolean;
	/** Set by sources that let Preview anchor an account's opening entry. */
	openingAnchor?: MigrationPreviewOpeningAnchor;
}

/** Preview-only metadata emitted by a source adapter without widening the commit IR. */
export interface MigrationPreviewMetadata {
	/** Keyed by `NormalizedAccount.ref`. */
	accounts?: ReadonlyMap<string, MigrationAccountPreviewMetadata>;
	flagTagMappings?: MigrationFlagTagMapping[];
	memberAttribution?: MigrationPreviewMemberAttribution[];
	transferPairing?: MigrationPreviewTransferPairing | null;
}

/**
 * What an adapter returns: the IR plus warnings (and optional preview metadata),
 * or the reasons the source can't be imported at all. Errors block the commit
 * and show in the preview.
 */
export type MigrationParseResult =
	| {
			ok: true;
			data: NormalizedBudgetImport;
			warnings: MigrationWarning[];
			/** How the source was read when it isn't in its current format, else null. */
			sourceFormat: string | null;
			previewMetadata?: MigrationPreviewMetadata;
	  }
	| { ok: false; errors: string[] };

export type MigrationSourceInput<S extends MigrationSourceId> = Extract<
	MigrationPreviewInput,
	{ source: S }
>;

/**
 * The **Migration Import** source seam: turns one source payload (uploaded file
 * or remote snapshot) into the normalized IR. An adapter never reads or writes
 * the database, so the preview and the commit can both run it. Register it in
 * `sources/index.ts` and mark its card `available` in `MIGRATION_SOURCES`;
 * the preview, validation and commit then work for it unchanged.
 */
export interface MigrationSourceAdapter<
	TSource extends MigrationSourceId = MigrationSourceId,
> {
	id: TSource;
	load(
		input: MigrationSourceInput<TSource>,
	): MigrationParseResult | Promise<MigrationParseResult>;
}
