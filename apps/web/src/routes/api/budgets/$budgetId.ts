import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { withAttachmentCleanup } from "@/lib/attachments/storage-deletion";
import { db } from "../../../db";
import { requireBudgetAccess } from "../../../lib/auth-middleware";
import type { BudgetDetails } from "../../../lib/contracts/budget";
import {
	COLLABORATION_SETTING_KEYS,
	type CollaborationSettingKey,
} from "../../../lib/contracts/common";
import {
	BudgetService,
	BudgetServiceError,
} from "../../../lib/services/budget-service";

const budgetService = new BudgetService(db);

const collaborationSettingsShape = Object.fromEntries(
	COLLABORATION_SETTING_KEYS.map((key) => [key, z.boolean().optional()]),
) as Record<CollaborationSettingKey, z.ZodOptional<z.ZodBoolean>>;

const updateBudgetSchema = z.object({
	name: z.string().trim().min(1).optional(),
	currency: z.string().optional(),
	timezone: z.unknown().optional(),
	mode: z.unknown().optional(),
	referenceMonthlyIncome: z.int().nonnegative().nullable().optional(),
	...collaborationSettingsShape,
});

function isCollaborationSettingKey(
	key: PropertyKey | undefined,
): key is CollaborationSettingKey {
	return (
		typeof key === "string" &&
		(COLLABORATION_SETTING_KEYS as readonly string[]).includes(key)
	);
}

export const Route = createFileRoute("/api/budgets/$budgetId")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId);
				const budget = budgetService.getById(params.budgetId);
				if (!budget) {
					return Response.json({ error: "Not found" }, { status: 404 });
				}
				return Response.json(budget satisfies BudgetDetails);
			},
			PATCH: async ({ request, params }) => {
				const access = await requireBudgetAccess(
					request,
					params.budgetId,
					"viewer",
				);
				const input = updateBudgetSchema.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success) {
					const collaborationIssue = input.error.issues.find(({ path }) =>
						isCollaborationSettingKey(path[0]),
					);
					return Response.json(
						{
							error: input.error.issues.some(
								({ path }) => path[0] === "referenceMonthlyIncome",
							)
								? "Reference Monthly Income must be a nonnegative integer amount or null"
								: collaborationIssue
									? `${String(collaborationIssue.path[0])} must be true or false`
									: "A valid name, currency, or timezone is required",
						},
						{ status: 400 },
					);
				}
				const hasChanges =
					input.data.name !== undefined ||
					input.data.currency !== undefined ||
					input.data.timezone !== undefined ||
					input.data.referenceMonthlyIncome !== undefined ||
					COLLABORATION_SETTING_KEYS.some(
						(key) => input.data[key] !== undefined,
					);
				try {
					budgetService.update(params.budgetId, input.data, access.budgetRole);
				} catch (error) {
					if (!(error instanceof BudgetServiceError)) throw error;
					return Response.json(
						{ error: error.message },
						{ status: error.status },
					);
				}
				if (!hasChanges) {
					return Response.json(
						{ error: "A valid name, currency, or timezone is required" },
						{ status: 400 },
					);
				}
				return Response.json(budgetService.getById(params.budgetId));
			},
			DELETE: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "owner");
				await withAttachmentCleanup(db, () =>
					budgetService.delete(params.budgetId),
				);
				return Response.json({ ok: true });
			},
		},
	},
});
