import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requirePersonalAccessToken } from "@/lib/auth-middleware";
import { UserSettingsService } from "@/lib/services/user-settings-service";

const users = new UserSettingsService(db);

export const Route = createFileRoute("/api/v1/user")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const { userId } = requirePersonalAccessToken(request);
				return Response.json({ data: users.getProfile(userId) });
			},
		},
	},
});
