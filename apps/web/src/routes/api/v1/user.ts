import { createFileRoute } from "@tanstack/react-router";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/schema";
import { requirePersonalAccessToken } from "@/lib/auth-middleware";

export const Route = createFileRoute("/api/v1/user")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const { userId } = requirePersonalAccessToken(request);
				const owner = db
					.select({
						id: user.id,
						name: user.name,
						email: user.email,
						image: user.image,
					})
					.from(user)
					.where(eq(user.id, userId))
					.get();
				return Response.json({ data: owner });
			},
		},
	},
});
