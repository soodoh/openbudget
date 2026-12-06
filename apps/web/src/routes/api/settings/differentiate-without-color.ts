import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../db";
import { requireSession } from "../../../lib/auth-middleware";
import { UserSettingsService } from "../../../lib/services/user-settings-service";

const settings = new UserSettingsService(db);
const inputSchema = z.object({ differentiateWithoutColor: z.boolean() });

export const Route = createFileRoute(
	"/api/settings/differentiate-without-color",
)({
	server: {
		handlers: {
			PUT: async ({ request }) => {
				const { user } = await requireSession(request);
				const input = inputSchema.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success) {
					return Response.json(
						{ error: "differentiateWithoutColor must be a boolean" },
						{ status: 400 },
					);
				}
				settings.setDifferentiateWithoutColor(
					user.id,
					input.data.differentiateWithoutColor,
				);
				return Response.json(input.data);
			},
		},
	},
});
