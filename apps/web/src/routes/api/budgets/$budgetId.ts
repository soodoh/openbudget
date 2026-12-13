import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { withAttachmentCleanup } from "@/lib/attachments/storage-deletion";
import { db } from "../../../db";
import { requireBudgetAccess } from "../../../lib/auth-middleware";
import type { BudgetDetails } from "../../../lib/contracts/budget";
import {
	BudgetService,
	BudgetServiceError,
} from "../../../lib/services/budget-service";

const budgetService = new BudgetService(db);

const updateBudgetSchema = z.object({
	name: z.string().trim().min(1).optional(),
	currency: z.string().optional(),
	timezone: z.unknown().optional(),
	mode: z.unknown().optional(),
	referenceMonthlyIncome: z.int().nonnegative().nullable().optional(),
	showAttributionOnSolo: z.boolean().optional(),
	autoFlagImported: z.boolean().optional(),
	autoFlagScheduled: z.boolean().optional(),
	autoFlagUncategorized: z.boolean().optional(),
	autoAssignReviewerFromAttribution: z.boolean().optional(),
});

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
					return Response.json(
						{
							error: input.error.issues.some(
								({ path }) => path[0] === "referenceMonthlyIncome",
							)
								? "Reference Monthly Income must be a nonnegative integer amount or null"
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
					Object.entries(input.data).some(([key, value]) =>
						key.startsWith("auto") || key === "showAttributionOnSolo"
							? value !== undefined
							: false,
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
