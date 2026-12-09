import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { UserSettingsService } from "@/lib/services/user-settings-service";
import { apiV1Handlers } from "@/server/api-v1";

const users = new UserSettingsService(db);

export const Route = createFileRoute("/api/v1/user")({
	server: {
		handlers: apiV1Handlers({
			GET: ({ token }) =>
				Response.json({ data: users.getProfile(token.userId) }),
		}),
	},
});
