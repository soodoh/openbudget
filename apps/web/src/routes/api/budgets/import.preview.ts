import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireSession } from "@/lib/auth-middleware";
import { migrationPreviewInput } from "@/lib/contracts/migration";
import {
	MigrationImportService,
	migrationImportResponse,
} from "@/lib/migration/migration-import-service";

const migrationImportService = new MigrationImportService(db);

/** Parse & Stage a Migration Import source file. Writes nothing. */
export const Route = createFileRoute("/api/budgets/import/preview")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				await requireSession(request);
				return migrationImportResponse(
					request,
					migrationPreviewInput,
					async (input) =>
						Response.json(await migrationImportService.preview(input)),
				);
			},
		},
	},
});
