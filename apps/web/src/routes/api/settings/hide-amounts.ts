import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../db";
import { requireSession } from "../../../lib/auth-middleware";
import { UserSettingsService } from "../../../lib/services/user-settings-service";

const settings = new UserSettingsService(db);
const inputSchema = z.object({ hideAmounts: z.boolean() });

export const Route = createFileRoute("/api/settings/hide-amounts")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const { user } = await requireSession(request);
				return Response.json(
					{ hideAmounts: settings.getHideAmounts(user.id) },
					{ headers: { "Cache-Control": "private, no-store" } },
				);
			},
			PUT: async ({ request }) => {
				const { user } = await requireSession(request);
				const input = inputSchema.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success) {
					return Response.json(
						{ error: "hideAmounts must be a boolean" },
						{ status: 400 },
					);
				}
				settings.setHideAmounts(user.id, input.data.hideAmounts);
				return Response.json(input.data);
			},
		},
	},
});
