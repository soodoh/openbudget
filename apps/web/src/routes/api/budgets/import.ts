import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireSession } from "@/lib/auth-middleware";
import { migrationCommitInput } from "@/lib/contracts/migration";
import {
	MigrationImportService,
	migrationImportResponse,
} from "@/lib/migration/migration-import-service";

const migrationImportService = new MigrationImportService(db);

/**
 * Commit a Migration Import: creates a new Budget owned only by the signed-in
 * user, in one transaction.
 */
export const Route = createFileRoute("/api/budgets/import")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const session = await requireSession(request);
				return migrationImportResponse(
					request,
					migrationCommitInput,
					async (input) =>
						Response.json(
							await migrationImportService.commit(session.user.id, input),
							{ status: 201 },
						),
				);
			},
		},
	},
});
